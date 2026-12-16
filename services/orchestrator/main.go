package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
)

type expressionRequest struct {
	Expression string `json:"expression"`
}
type equationRequest struct {
	Equation string `json:"equation"`
}
type mathIRValidationRequest struct {
	SourceText string          `json:"source_text"`
	MathIR     json.RawMessage `json:"math_ir"`
}
type verifyRequest struct {
	Expression     string  `json:"expression"`
	ExpectedAnswer string  `json:"expected_answer"`
	ExpectedUnit   *string `json:"expected_unit,omitempty"`
}
type compareRequest struct {
	Expressions []string `json:"expressions"`
}
type submittedStep struct {
	Expression     string  `json:"expression"`
	ProposedResult string  `json:"proposed_result"`
	Explanation    *string `json:"explanation,omitempty"`
}
type verifyStepsRequest struct {
	Steps []submittedStep `json:"steps"`
}
type verifyEquationStepsRequest struct {
	Equations []string `json:"equations"`
}
type errorResponse struct {
	Error string `json:"error"`
}

const maxEngineResponseBytes = 1 << 20

func main() {
	engineURL := os.Getenv("MATH_ENGINE_URL")
	if engineURL == "" {
		engineURL = "http://127.0.0.1:8081"
	}
	client := &http.Client{Timeout: 8 * time.Second}
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	r := newRouter(engineURL, client, log)
	addr := os.Getenv("LISTEN_ADDR")
	if addr == "" {
		addr = "127.0.0.1:8080"
	}
	log.Info("orchestrator listening", "address", addr)
	server := &http.Server{Addr: addr, Handler: r, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second}
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Error("server stopped", "error", err)
	}
}

func newRouter(engineURL string, client *http.Client, log *slog.Logger) http.Handler {
	r := chi.NewRouter()
	r.Use(requestContext, recoverer, timeout)
	runPath := strings.TrimSpace(os.Getenv("MATH_RUNS_PATH"))
	if runPath == "" {
		runPath = "data/runs.jsonl"
	}
	store, storeErr := openRunStore(runPath)
	benchmarkPath := strings.TrimSpace(os.Getenv("MATH_BENCHMARKS_PATH"))
	if benchmarkPath == "" {
		benchmarkPath = "data/benchmarks.jsonl"
	}
	benchmarks, benchmarkErr := openBenchmarkStore(benchmarkPath)
	if benchmarkErr == nil {
		benchmarks.interpret = benchmarkInterpreter(makeInterpretHandler(engineURL, client, log))
		if cfg, err := loadProviderConfig(); err == nil {
			benchmarks.interpretModel = cfg.Name + "/" + cfg.Model
		}
		benchmarks.resumeQueued()
	}
	datasetDirectory := datasetRoot()
	r.Get("/health", func(w http.ResponseWriter, req *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "service": "orchestrator"})
	})
	r.Get("/ready", func(w http.ResponseWriter, req *http.Request) {
		ctx, cancel := context.WithTimeout(req.Context(), 2*time.Second)
		defer cancel()
		engineReq, _ := http.NewRequestWithContext(ctx, http.MethodGet, engineURL+"/ready", nil)
		res, err := client.Do(engineReq)
		if err != nil {
			writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "math engine unavailable"})
			return
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "math engine not ready"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
	})
	r.Get("/api/v1/datasets", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"datasets": listDatasetInfo(datasetDirectory)})
	})
	r.Route("/api/v1/benchmarks", func(r chi.Router) {
		r.Post("/", func(w http.ResponseWriter, req *http.Request) {
			if benchmarkErr != nil {
				writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "benchmark storage is unavailable"})
				return
			}
			req.Body = http.MaxBytesReader(w, req.Body, maxBenchmarkInputBytes)
			decoder := json.NewDecoder(req.Body)
			decoder.DisallowUnknownFields()
			var input benchmarkRequest
			if err := decoder.Decode(&input); err != nil {
				var tooLarge *http.MaxBytesError
				if errors.As(err, &tooLarge) {
					writeJSON(w, http.StatusRequestEntityTooLarge, errorResponse{Error: "benchmark request exceeds 16 MiB"})
					return
				}
				writeJSON(w, http.StatusBadRequest, errorResponse{Error: "invalid benchmark request"})
				return
			}
			var trailing any
			if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
				writeJSON(w, http.StatusBadRequest, errorResponse{Error: "request must contain one JSON object"})
				return
			}
			input.IdempotencyKey = req.Header.Get("Idempotency-Key")
			if input.Mode == "interpretation" {
				if len(input.Examples) != 0 || input.Model != "" {
					writeJSON(w, http.StatusBadRequest, errorResponse{Error: "interpretation jobs read questions and references from the selected local split"})
					return
				}
				cfg, err := loadProviderConfig()
				if err != nil {
					writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "model interpretation is not configured"})
					return
				}
				limit := input.Limit
				if limit == 0 {
					limit = 100
				}
				rows, revision, err := loadLocalBenchmarkQuestions(datasetDirectory, input.DatasetID, input.Split, limit)
				if err != nil {
					writeJSON(w, http.StatusBadRequest, errorResponse{Error: err.Error()})
					return
				}
				input.Model, input.Examples, input.DatasetRevision, input.PromptVersion = cfg.Name+"/"+cfg.Model, rows, revision, promptVersion
			} else if input.Mode == "" || input.Mode == "score_predictions" {
				input.Mode = "score_predictions"
			} else {
				writeJSON(w, http.StatusBadRequest, errorResponse{Error: "unsupported benchmark mode"})
				return
			}
			job, err := benchmarks.create(input)
			if err != nil {
				if errors.Is(err, errIdempotencyConflict) {
					writeJSON(w, http.StatusConflict, errorResponse{Error: err.Error()})
					return
				}
				if errors.Is(err, errBenchmarkQueueFull) {
					w.Header().Set("Retry-After", "1")
					writeJSON(w, http.StatusTooManyRequests, errorResponse{Error: err.Error()})
					return
				}
				writeJSON(w, http.StatusBadRequest, errorResponse{Error: err.Error()})
				return
			}
			benchmarks.start(job.ID)
			job, _ = benchmarks.get(job.ID)
			writeJSON(w, http.StatusAccepted, job)
		})
		r.Get("/", func(w http.ResponseWriter, req *http.Request) {
			if benchmarkErr != nil {
				writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "benchmark storage is unavailable"})
				return
			}
			limit, err := queryInt(req, "limit", 20, 1, 100)
			if err != nil {
				writeJSON(w, http.StatusBadRequest, errorResponse{Error: "limit must be between 1 and 100"})
				return
			}
			offset, err := queryInt(req, "offset", 0, 0, 100000)
			if err != nil {
				writeJSON(w, http.StatusBadRequest, errorResponse{Error: "offset must be between 0 and 100000"})
				return
			}
			rows, total := benchmarks.list(limit, offset)
			writeJSON(w, http.StatusOK, map[string]any{"benchmarks": rows, "total": total, "limit": limit, "offset": offset})
		})
		r.Route("/{id}", func(r chi.Router) {
			r.Get("/", func(w http.ResponseWriter, req *http.Request) {
				if benchmarkErr != nil {
					writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "benchmark storage is unavailable"})
					return
				}
				job, ok := benchmarks.get(chi.URLParam(req, "id"))
				if !ok {
					writeJSON(w, http.StatusNotFound, errorResponse{Error: "benchmark not found"})
					return
				}
				writeJSON(w, http.StatusOK, job)
			})
			r.Get("/events", func(w http.ResponseWriter, req *http.Request) {
				if benchmarkErr != nil {
					writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "benchmark storage is unavailable"})
					return
				}
				flusher, ok := w.(http.Flusher)
				if !ok {
					writeJSON(w, http.StatusInternalServerError, errorResponse{Error: "streaming is unavailable"})
					return
				}
				w.Header().Set("Content-Type", "text/event-stream")
				w.Header().Set("Cache-Control", "no-cache")
				w.Header().Set("X-Accel-Buffering", "no")
				ticker := time.NewTicker(500 * time.Millisecond)
				defer ticker.Stop()
				last := ""
				for {
					job, exists := benchmarks.get(chi.URLParam(req, "id"))
					if !exists {
						return
					}
					job.Results = nil
					encoded := mustEncode(job)
					if encoded != last {
						_, _ = fmt.Fprintf(w, "event: progress\ndata: %s\n\n", encoded)
						flusher.Flush()
						last = encoded
					}
					if job.Status == "completed" || job.Status == "failed" || job.Status == "cancelled" {
						return
					}
					select {
					case <-req.Context().Done():
						return
					case <-ticker.C:
					}
				}
			})
			r.Post("/cancel", func(w http.ResponseWriter, req *http.Request) {
				if benchmarkErr != nil {
					writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "benchmark storage is unavailable"})
					return
				}
				if !benchmarks.cancel(chi.URLParam(req, "id")) {
					writeJSON(w, http.StatusConflict, errorResponse{Error: "benchmark cannot be cancelled in its current state"})
					return
				}
				job, _ := benchmarks.get(chi.URLParam(req, "id"))
				writeJSON(w, http.StatusAccepted, job)
			})
		})
	})
	r.Get("/api/v1/datasets/{datasetID}", func(w http.ResponseWriter, req *http.Request) {
		dataset, ok := getDatasetInfo(datasetDirectory, chi.URLParam(req, "datasetID"))
		if !ok {
			writeJSON(w, http.StatusNotFound, errorResponse{Error: "dataset not found"})
			return
		}
		writeJSON(w, http.StatusOK, dataset)
	})
	r.Get("/api/v1/datasets/{datasetID}/problems", func(w http.ResponseWriter, req *http.Request) {
		id := chi.URLParam(req, "datasetID")
		if _, ok := getDatasetInfo(datasetDirectory, id); !ok {
			writeJSON(w, http.StatusNotFound, errorResponse{Error: "dataset not found"})
			return
		}
		limit, err := queryInt(req, "limit", 20, 1, 20)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "limit must be between 1 and 20"})
			return
		}
		offset, err := queryInt(req, "offset", 0, 0, 100000)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "offset must be between 0 and 100000"})
			return
		}
		split, query, category := req.URL.Query().Get("split"), req.URL.Query().Get("q"), req.URL.Query().Get("category")
		if len(category) > 64 {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "category filter exceeds 64 bytes"})
			return
		}
		rows, total, err := listDatasetProblems(datasetDirectory, id, split, query, category, limit, offset)
		if err != nil {
			if err.Error() == "unknown dataset" {
				writeJSON(w, http.StatusNotFound, errorResponse{Error: "dataset not found"})
			} else if strings.Contains(err.Error(), "query") || strings.Contains(err.Error(), "split") {
				writeJSON(w, http.StatusBadRequest, errorResponse{Error: err.Error()})
			} else {
				writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "local dataset records are unavailable"})
			}
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"dataset_id": id, "problems": rows, "total": total, "limit": limit, "offset": offset, "split": split, "query": query, "category": category})
	})
	r.Get("/api/v1/runs", func(w http.ResponseWriter, req *http.Request) {
		if storeErr != nil {
			writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "run history is unavailable"})
			return
		}
		limit, err := queryInt(req, "limit", 20, 1, 100)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "limit must be between 1 and 100"})
			return
		}
		offset, err := queryInt(req, "offset", 0, 0, 100000)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "offset must be between 0 and 100000"})
			return
		}
		rows, total := store.list(limit, offset)
		writeJSON(w, http.StatusOK, map[string]any{"runs": summarizeRuns(rows), "total": total, "limit": limit, "offset": offset})
	})
	r.Get("/api/v1/errors", func(w http.ResponseWriter, req *http.Request) {
		if storeErr != nil {
			writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "run history is unavailable"})
			return
		}
		limit, err := queryInt(req, "limit", 5, 1, 5)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "limit must be between 1 and 5"})
			return
		}
		offset, err := queryInt(req, "offset", 0, 0, 100000)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "offset must be between 0 and 100000"})
			return
		}
		query := req.URL.Query().Get("q")
		if len(query) > 256 {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "search query exceeds 256 bytes"})
			return
		}
		cases, total, categories := store.failures(query, limit, offset)
		writeJSON(w, http.StatusOK, map[string]any{"failures": cases, "total": total, "limit": limit, "offset": offset, "query": query, "categories": categories})
	})
	r.Route("/api/v1/runs/{id}", func(r chi.Router) {
		r.Get("/", func(w http.ResponseWriter, req *http.Request) {
			run, ok := getRun(w, store, storeErr, chi.URLParam(req, "id"))
			if ok {
				writeJSON(w, http.StatusOK, run)
			}
		})
		r.Get("/trace", func(w http.ResponseWriter, req *http.Request) {
			run, ok := getRun(w, store, storeErr, chi.URLParam(req, "id"))
			if ok {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusOK)
				_, _ = w.Write(run.Output)
			}
		})
		r.Get("/graph", func(w http.ResponseWriter, req *http.Request) {
			run, ok := getRun(w, store, storeErr, chi.URLParam(req, "id"))
			if !ok {
				return
			}
			graph, err := buildRunGraph(run)
			if err != nil {
				writeJSON(w, http.StatusUnprocessableEntity, errorResponse{Error: err.Error()})
				return
			}
			writeJSON(w, http.StatusOK, graph)
		})
		r.Get("/events", func(w http.ResponseWriter, req *http.Request) {
			run, ok := getRun(w, store, storeErr, chi.URLParam(req, "id"))
			if !ok {
				return
			}
			w.Header().Set("Content-Type", "text/event-stream")
			w.Header().Set("Cache-Control", "no-cache")
			_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", run.Status, mustEncode(run))
		})
		r.Post("/replay", func(w http.ResponseWriter, req *http.Request) {
			run, ok := getRun(w, store, storeErr, chi.URLParam(req, "id"))
			if !ok {
				return
			}
			endpoint, exists := runEndpoint(run.Operation)
			if !exists {
				writeJSON(w, http.StatusConflict, errorResponse{Error: "this run type cannot be replayed"})
				return
			}
			proxyAndRecord(w, req, engineURL+endpoint, json.RawMessage(run.Input), client, log, store, run.Operation)
		})
		r.Delete("/", func(w http.ResponseWriter, req *http.Request) {
			if storeErr != nil {
				writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "run history is unavailable"})
				return
			}
			if !store.delete(chi.URLParam(req, "id")) {
				writeJSON(w, http.StatusNotFound, errorResponse{Error: "run not found or could not be deleted"})
				return
			}
			w.WriteHeader(http.StatusNoContent)
		})
	})
	r.Get("/api/v1/models", func(w http.ResponseWriter, req *http.Request) {
		cfg, err := loadProviderConfig()
		if err != nil {
			writeJSON(w, http.StatusOK, map[string]any{"configured": false, "deterministic_mode_available": true})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"configured": true, "provider": cfg.Name, "model": cfg.Model, "deterministic_mode_available": true})
	})
	r.Post("/api/v1/problems/interpret", makeInterpretHandler(engineURL, client, log))
	r.Post("/api/v1/solve", func(w http.ResponseWriter, req *http.Request) {
		var body equationRequest
		if !decodeJSONBody(w, req, &body) {
			return
		}
		if strings.TrimSpace(body.Equation) == "" {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "provide an equation"})
			return
		}
		proxyAndRecord(w, req, engineURL+"/v1/solve", body, client, log, store, "solve")
	})
	for _, route := range []struct{ path, endpoint, operation string }{
		{"/api/v1/plans/validate", "/v1/validate", "validate"},
		{"/api/v1/plans/execute", "/v1/execute-plan", "execute-plan"},
	} {
		r.Post(route.path, func(w http.ResponseWriter, req *http.Request) {
			var body mathIRValidationRequest
			if !decodeJSONBody(w, req, &body) {
				return
			}
			var plan map[string]json.RawMessage
			planErr := json.Unmarshal(body.MathIR, &plan)
			if strings.TrimSpace(body.SourceText) == "" || planErr != nil || plan == nil {
				writeJSON(w, http.StatusBadRequest, errorResponse{Error: "provide source_text and a valid MathIR object"})
				return
			}
			proxyAndRecord(w, req, engineURL+route.endpoint, body, client, log, store, route.operation)
		})
	}
	r.Post("/api/v1/problems", func(w http.ResponseWriter, req *http.Request) {
		var body expressionRequest
		if !decodeJSONBody(w, req, &body) {
			return
		}
		if strings.TrimSpace(body.Expression) == "" {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "provide an expression"})
			return
		}
		proxyAndRecord(w, req, engineURL+"/v1/execute", body, client, log, store, "execute")
	})
	r.Post("/api/v1/verify", func(w http.ResponseWriter, req *http.Request) {
		var body verifyRequest
		if !decodeJSONBody(w, req, &body) {
			return
		}
		if strings.TrimSpace(body.Expression) == "" || strings.TrimSpace(body.ExpectedAnswer) == "" {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "provide an expression and expected_answer"})
			return
		}
		proxyAndRecord(w, req, engineURL+"/v1/verify", body, client, log, store, "verify")
	})
	r.Post("/api/v1/verify-steps", func(w http.ResponseWriter, req *http.Request) {
		var body verifyStepsRequest
		if !decodeJSONBody(w, req, &body) {
			return
		}
		if len(body.Steps) == 0 || len(body.Steps) > 32 {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "provide between 1 and 32 solution steps"})
			return
		}
		totalBytes := 0
		for _, step := range body.Steps {
			totalBytes += len(step.Expression) + len(step.ProposedResult)
			if step.Explanation != nil {
				totalBytes += len(*step.Explanation)
			}
			if strings.TrimSpace(step.Expression) == "" || strings.TrimSpace(step.ProposedResult) == "" {
				writeJSON(w, http.StatusBadRequest, errorResponse{Error: "each step requires an expression and proposed_result"})
				return
			}
		}
		if totalBytes > 12*1024 {
			writeJSON(w, http.StatusRequestEntityTooLarge, errorResponse{Error: "combined solution steps exceed 12288 bytes"})
			return
		}
		proxyAndRecord(w, req, engineURL+"/v1/verify-steps", body, client, log, store, "verify-steps")
	})
	r.Post("/api/v1/verify-equation-steps", func(w http.ResponseWriter, req *http.Request) {
		var body verifyEquationStepsRequest
		if !decodeJSONBody(w, req, &body) {
			return
		}
		if len(body.Equations) < 2 || len(body.Equations) > 32 {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "provide between 2 and 32 equation lines"})
			return
		}
		totalBytes := 0
		for _, equation := range body.Equations {
			totalBytes += len(equation)
			if strings.TrimSpace(equation) == "" {
				writeJSON(w, http.StatusBadRequest, errorResponse{Error: "equation lines cannot be empty"})
				return
			}
		}
		if totalBytes > 12*1024 {
			writeJSON(w, http.StatusRequestEntityTooLarge, errorResponse{Error: "combined equation lines exceed 12288 bytes"})
			return
		}
		proxyAndRecord(w, req, engineURL+"/v1/verify-equation-steps", body, client, log, store, "verify-equation-steps")
	})
	r.Post("/api/v1/compare", func(w http.ResponseWriter, req *http.Request) {
		var body compareRequest
		if !decodeJSONBody(w, req, &body) {
			return
		}
		if len(body.Expressions) < 2 || len(body.Expressions) > 8 {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "provide between 2 and 8 expressions"})
			return
		}
		totalBytes := 0
		for _, expression := range body.Expressions {
			totalBytes += len(expression)
			if strings.TrimSpace(expression) == "" {
				writeJSON(w, http.StatusBadRequest, errorResponse{Error: "expressions cannot be empty"})
				return
			}
		}
		if totalBytes > 16*1024 {
			writeJSON(w, http.StatusRequestEntityTooLarge, errorResponse{Error: "combined expression input exceeds 16384 bytes"})
			return
		}
		proxyAndRecord(w, req, engineURL+"/v1/compare", body, client, log, store, "compare")
	})
	return r
}

func decodeJSONBody(w http.ResponseWriter, req *http.Request, value any) bool {
	req.Body = http.MaxBytesReader(w, req.Body, 16*1024)
	decoder := json.NewDecoder(req.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(value); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeJSON(w, http.StatusRequestEntityTooLarge, errorResponse{Error: "request body exceeds 16 KiB"})
		} else {
			writeJSON(w, http.StatusBadRequest, errorResponse{Error: "invalid request JSON"})
		}
		return false
	}
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		writeJSON(w, http.StatusBadRequest, errorResponse{Error: "request must contain one JSON object"})
		return false
	}
	return true
}

func proxyEngine(w http.ResponseWriter, req *http.Request, endpoint string, body any, client *http.Client, log *slog.Logger) {
	payload, err := json.Marshal(body)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, errorResponse{Error: "invalid request"})
		return
	}
	ctx, cancel := context.WithTimeout(req.Context(), 8*time.Second)
	defer cancel()
	engineReq, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		writeJSON(w, http.StatusBadGateway, errorResponse{Error: "invalid engine configuration"})
		return
	}
	engineReq.Header.Set("Content-Type", "application/json")
	res, err := client.Do(engineReq)
	if err != nil {
		log.Error("engine request failed", "request_id", req.Context().Value(requestIDKey{}), "error", err)
		writeJSON(w, http.StatusBadGateway, errorResponse{Error: "math engine unavailable"})
		return
	}
	defer res.Body.Close()
	if res.StatusCode >= http.StatusInternalServerError {
		log.Error("engine returned failure", "request_id", req.Context().Value(requestIDKey{}), "status", res.StatusCode)
		writeJSON(w, http.StatusBadGateway, errorResponse{Error: "math engine failed"})
		return
	}
	responseBody, err := io.ReadAll(io.LimitReader(res.Body, maxEngineResponseBytes+1))
	if err != nil || len(responseBody) > maxEngineResponseBytes || !json.Valid(responseBody) {
		log.Error("engine returned invalid response", "request_id", req.Context().Value(requestIDKey{}))
		writeJSON(w, http.StatusBadGateway, errorResponse{Error: "invalid response from math engine"})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(res.StatusCode)
	_, _ = w.Write(responseBody)
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

type requestIDKey struct{}

func requestContext(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var id [12]byte
		if _, err := rand.Read(id[:]); err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		requestID := hex.EncodeToString(id[:])
		w.Header().Set("X-Request-ID", requestID)
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), requestIDKey{}, requestID)))
	})
}
func recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if recover() != nil {
				writeJSON(w, http.StatusInternalServerError, errorResponse{Error: "internal error"})
			}
		}()
		next.ServeHTTP(w, r)
	})
}
func timeout(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if strings.HasSuffix(req.URL.Path, "/events") {
			next.ServeHTTP(w, req)
			return
		}
		http.TimeoutHandler(next, 10*time.Second, `{"error":"request timed out"}`).ServeHTTP(w, req)
	})
}
