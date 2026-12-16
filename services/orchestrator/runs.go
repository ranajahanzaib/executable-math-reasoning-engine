package main

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const maxRunLedgerBytes = 64 << 20

type runRecord struct {
	ID         string          `json:"id"`
	Operation  string          `json:"operation"`
	Status     string          `json:"status"`
	CreatedAt  time.Time       `json:"created_at"`
	DurationMS int64           `json:"duration_ms"`
	Input      json.RawMessage `json:"input"`
	Output     json.RawMessage `json:"output"`
}

type runSummary struct {
	ID         string    `json:"id"`
	Operation  string    `json:"operation"`
	Status     string    `json:"status"`
	CreatedAt  time.Time `json:"created_at"`
	DurationMS int64     `json:"duration_ms"`
}

type errorCase struct {
	RunID      string          `json:"run_id"`
	Operation  string          `json:"operation"`
	Category   string          `json:"category"`
	CreatedAt  time.Time       `json:"created_at"`
	DurationMS int64           `json:"duration_ms"`
	ErrorCode  string          `json:"error_code,omitempty"`
	Message    string          `json:"message,omitempty"`
	Input      json.RawMessage `json:"input"`
	Output     json.RawMessage `json:"output"`
}

type runGraphNode struct {
	ID         string `json:"id"`
	Kind       string `json:"kind"`
	Label      string `json:"label"`
	Rule       string `json:"rule,omitempty"`
	ExactValue string `json:"exact_value,omitempty"`
	SourceSpan []int  `json:"source_span,omitempty"`
	Status     string `json:"status"`
}

type runGraphEdge struct {
	Source string `json:"source"`
	Target string `json:"target"`
	Kind   string `json:"kind"`
	Label  string `json:"label,omitempty"`
}

type runGraph struct {
	RunID      string         `json:"run_id"`
	SourceText string         `json:"source_text,omitempty"`
	Nodes      []runGraphNode `json:"nodes"`
	Edges      []runGraphEdge `json:"edges"`
	Scope      string         `json:"scope"`
}

func graphString(object map[string]json.RawMessage, key string) string {
	var value string
	_ = json.Unmarshal(object[key], &value)
	return value
}

func buildRunGraph(run runRecord) (runGraph, error) {
	graph := runGraph{
		RunID: run.ID,
		Nodes: []runGraphNode{{ID: "$source", Kind: "source", Label: run.Operation + " input", Status: "recorded"}},
		Edges: []runGraphEdge{},
		Scope: "Shows the recorded source and ordered trace steps. Edges encode execution order, not operand dependencies or independent verification.",
	}
	var input map[string]json.RawMessage
	if err := json.Unmarshal(run.Input, &input); err != nil {
		return runGraph{}, errors.New("stored run input is not a JSON object")
	}
	for _, key := range []string{"expression", "equation", "source_text"} {
		if label := graphString(input, key); label != "" {
			graph.Nodes[0].Label = label
			graph.SourceText = label
			break
		}
	}
	var output map[string]json.RawMessage
	if err := json.Unmarshal(run.Output, &output); err != nil {
		return runGraph{}, errors.New("stored run output is not a JSON object")
	}
	var failure struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	}
	if raw := output["error"]; len(raw) > 0 {
		_ = json.Unmarshal(raw, &failure)
	}
	if failure.Code != "" || run.Status == "failed" {
		label := failure.Message
		if label == "" {
			label = "Execution failed"
		}
		graph.Nodes = append(graph.Nodes, runGraphNode{ID: "failure", Kind: "failure", Label: label, Rule: failure.Code, Status: "failed"})
		graph.Edges = append(graph.Edges, runGraphEdge{Source: "source", Target: "failure", Kind: "execution_order"})
		return graph, nil
	}

	var payload map[string]json.RawMessage
	for _, key := range []string{"result", "execution", "computed"} {
		if raw := output[key]; len(raw) > 0 && json.Unmarshal(raw, &payload) == nil {
			break
		}
	}
	if payload == nil {
		payload = output
	}
	var quantities []struct {
		ID         string `json:"id"`
		Label      string `json:"label"`
		ExactValue string `json:"exact_value"`
		SourceSpan []int  `json:"source_span"`
	}
	if raw := payload["quantities"]; len(raw) > 0 {
		if err := json.Unmarshal(raw, &quantities); err != nil {
			return runGraph{}, errors.New("stored run has an invalid quantity list")
		}
	}
	var steps []struct {
		ID         string   `json:"id"`
		Operands   []string `json:"operands"`
		Expression string   `json:"expression"`
		Rule       string   `json:"rule"`
		ExactValue string   `json:"exact_value"`
	}
	if raw := payload["steps"]; len(raw) > 0 {
		if err := json.Unmarshal(raw, &steps); err != nil {
			return runGraph{}, errors.New("stored run trace has an invalid step list")
		}
	}
	dependencyTrace := len(quantities) > 0
	for _, step := range steps {
		if step.ID == "" || len(step.Operands) == 0 {
			dependencyTrace = false
			break
		}
	}
	if dependencyTrace {
		graph.Scope = "Operand edges follow the deterministic evaluator's recorded references; source spans are UTF-8 byte offsets in the submitted input. This graph is computational provenance, not independent verification."
		known := map[string]bool{"$source": true}
		for _, quantity := range quantities {
			if quantity.ID == "" || known[quantity.ID] {
				return runGraph{}, errors.New("stored run has duplicate or empty quantity identifiers")
			}
			known[quantity.ID] = true
			span := quantity.SourceSpan
			if len(span) != 2 || span[0] < 0 || span[1] < span[0] {
				span = nil
			}
			graph.Nodes = append(graph.Nodes, runGraphNode{ID: quantity.ID, Kind: "source_quantity", Label: quantity.Label, ExactValue: quantity.ExactValue, SourceSpan: span, Status: "recorded"})
			graph.Edges = append(graph.Edges, runGraphEdge{Source: "$source", Target: quantity.ID, Kind: "source_reference"})
		}
		for _, step := range steps {
			if known[step.ID] {
				return runGraph{}, errors.New("stored run has duplicate trace node identifiers")
			}
			for _, operand := range step.Operands {
				if !known[operand] {
					return runGraph{}, errors.New("stored trace references a missing, forward, or self-referential operand")
				}
			}
			known[step.ID] = true
			label := step.Expression
			if label == "" {
				label = step.Rule
			}
			graph.Nodes = append(graph.Nodes, runGraphNode{ID: step.ID, Kind: "operation", Label: label, Rule: step.Rule, ExactValue: step.ExactValue, Status: "completed"})
			for index, operand := range step.Operands {
				graph.Edges = append(graph.Edges, runGraphEdge{Source: operand, Target: step.ID, Kind: "operand", Label: fmt.Sprintf("operand %d", index+1)})
			}
		}
		resultNode := graphString(payload, "result_node")
		if !known[resultNode] {
			return runGraph{}, errors.New("stored response references a missing result node")
		}
		var exact string
		for _, key := range []string{"exact", "result_exact"} {
			if exact = graphString(payload, key); exact != "" {
				break
			}
		}
		if exact == "" {
			return runGraph{}, errors.New("stored response has no supported exact result")
		}
		graph.Nodes = append(graph.Nodes, runGraphNode{ID: "$result", Kind: "final_result", Label: "Exact result", ExactValue: exact, Status: "completed"})
		graph.Edges = append(graph.Edges, runGraphEdge{Source: resultNode, Target: "$result", Kind: "result"})
		return graph, nil
	}

	previous := "$source"
	for index, step := range steps {
		id := step.ID
		if id == "" {
			id = fmt.Sprintf("step-%d", index+1)
		}
		label := step.Expression
		if label == "" {
			label = step.Rule
		}
		graph.Nodes = append(graph.Nodes, runGraphNode{ID: id, Kind: "operation", Label: label, Rule: step.Rule, ExactValue: step.ExactValue, Status: "completed"})
		graph.Edges = append(graph.Edges, runGraphEdge{Source: previous, Target: id, Kind: "execution_order"})
		previous = id
	}
	var exact string
	for _, key := range []string{"exact", "result_exact"} {
		if exact = graphString(payload, key); exact != "" {
			break
		}
	}
	if exact == "" {
		if len(steps) > 0 {
			exact = steps[len(steps)-1].ExactValue
		} else {
			return runGraph{}, errors.New("stored response has no supported exact result")
		}
	}
	graph.Nodes = append(graph.Nodes, runGraphNode{ID: "$result", Kind: "final_result", Label: "Exact result", ExactValue: exact, Status: "completed"})
	graph.Edges = append(graph.Edges, runGraphEdge{Source: previous, Target: "$result", Kind: "execution_order"})
	return graph, nil
}

type runEvent struct {
	Action string     `json:"action"`
	Run    *runRecord `json:"run,omitempty"`
	ID     string     `json:"id,omitempty"`
}

type runStore struct {
	mu   sync.Mutex
	path string
	rows map[string]runRecord
}

func openRunStore(path string) (*runStore, error) {
	if strings.TrimSpace(path) == "" {
		return nil, errors.New("run ledger path is empty")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, fmt.Errorf("create run ledger directory: %w", err)
	}
	store := &runStore{path: path, rows: make(map[string]runRecord)}
	file, err := os.OpenFile(path, os.O_RDONLY|os.O_CREATE, 0600)
	if err != nil {
		return nil, fmt.Errorf("open run ledger: %w", err)
	}
	defer file.Close()
	if err := file.Chmod(0600); err != nil {
		return nil, fmt.Errorf("secure run ledger: %w", err)
	}
	info, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if info.Size() > maxRunLedgerBytes {
		return nil, fmt.Errorf("run ledger exceeds %d bytes", maxRunLedgerBytes)
	}
	content, err := io.ReadAll(file)
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return nil, fmt.Errorf("read run ledger: %w", err)
	}
	if len(content) > 0 && content[len(content)-1] != '\n' {
		validLength := bytes.LastIndexByte(content, '\n') + 1
		file, err = os.OpenFile(path, os.O_WRONLY, 0600)
		if err != nil {
			return nil, fmt.Errorf("repair run ledger tail: %w", err)
		}
		err = file.Truncate(int64(validLength))
		if err == nil {
			err = file.Sync()
		}
		closeErr := file.Close()
		if err == nil {
			err = closeErr
		}
		if err != nil {
			return nil, fmt.Errorf("repair run ledger tail: %w", err)
		}
		content = content[:validLength]
	}
	scanner := bufio.NewScanner(bytes.NewReader(content))
	scanner.Buffer(make([]byte, 4096), 2<<20)
	for scanner.Scan() {
		var event runEvent
		if err := json.Unmarshal(scanner.Bytes(), &event); err != nil {
			return nil, fmt.Errorf("read run ledger event: %w", err)
		}
		switch event.Action {
		case "put":
			if event.Run == nil || event.Run.ID == "" {
				return nil, errors.New("run ledger contains an invalid record")
			}
			store.rows[event.Run.ID] = *event.Run
		case "delete":
			delete(store.rows, event.ID)
		default:
			return nil, fmt.Errorf("run ledger contains unknown action %q", event.Action)
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, fmt.Errorf("scan run ledger: %w", err)
	}
	return store, nil
}

func (s *runStore) append(event runEvent) error {
	data, err := json.Marshal(event)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	info, err := os.Stat(s.path)
	if err != nil {
		return err
	}
	if info.Size()+int64(len(data)+1) > maxRunLedgerBytes {
		return errors.New("run ledger capacity reached")
	}
	file, err := os.OpenFile(s.path, os.O_WRONLY|os.O_APPEND, 0600)
	if err != nil {
		return err
	}
	if _, err = file.Write(append(data, '\n')); err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil {
		return err
	}
	return closeErr
}

func (s *runStore) record(operation string, input, output []byte, status int, duration time.Duration) (runRecord, error) {
	var zero runRecord
	if len(input) > 1<<20 || len(output) > 1<<20 || !json.Valid(input) || !json.Valid(output) {
		return zero, errors.New("run payload is invalid or too large")
	}
	var idBytes [16]byte
	if _, err := rand.Read(idBytes[:]); err != nil {
		return zero, err
	}
	state := "completed"
	if status >= 400 {
		state = "failed"
	}
	run := runRecord{ID: hex.EncodeToString(idBytes[:]), Operation: operation, Status: state, CreatedAt: time.Now().UTC(), DurationMS: duration.Milliseconds(), Input: append(json.RawMessage(nil), input...), Output: append(json.RawMessage(nil), output...)}
	if err := s.append(runEvent{Action: "put", Run: &run}); err != nil {
		return zero, err
	}
	s.mu.Lock()
	s.rows[run.ID] = run
	s.mu.Unlock()
	return run, nil
}

func (s *runStore) get(id string) (runRecord, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	run, ok := s.rows[id]
	return run, ok
}

func (s *runStore) list(limit, offset int) ([]runRecord, int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows := make([]runRecord, 0, len(s.rows))
	for _, run := range s.rows {
		rows = append(rows, run)
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].CreatedAt.Equal(rows[j].CreatedAt) {
			return rows[i].ID > rows[j].ID
		}
		return rows[i].CreatedAt.After(rows[j].CreatedAt)
	})
	total := len(rows)
	if offset >= total {
		return []runRecord{}, total
	}
	rows = rows[offset:]
	if len(rows) > limit {
		rows = rows[:limit]
	}
	return rows, total
}

func classifyFailure(code string) string {
	switch strings.ToLower(strings.TrimSpace(code)) {
	case "divisionbyzero", "division_by_zero":
		return "Arithmetic error"
	case "unitmismatch", "unit_mismatch":
		return "Unit mismatch"
	case "mathirconstraint", "mathir_constraint":
		return "Constraint violation"
	case "mathirinvalid", "mathirreference", "mathir_invalid", "mathir_reference":
		return "Invalid MathIR"
	case "mathirunsupported", "equationunsupported", "mathir_unsupported", "equation_unsupported", "unsupported_capability":
		return "Unsupported operation"
	case "mathirsourcemismatch", "mathirsource_mismatch", "mathir_source_mismatch":
		return "Source mismatch"
	default:
		return "Unclassified"
	}
}

func (s *runStore) failures(query string, limit, offset int) ([]errorCase, int, map[string]int) {
	s.mu.Lock()
	rows := make([]runRecord, 0)
	for _, run := range s.rows {
		if run.Status == "failed" {
			rows = append(rows, run)
		}
	}
	s.mu.Unlock()
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].CreatedAt.Equal(rows[j].CreatedAt) {
			return rows[i].ID > rows[j].ID
		}
		return rows[i].CreatedAt.After(rows[j].CreatedAt)
	})
	needle := strings.ToLower(strings.TrimSpace(query))
	cases := make([]errorCase, 0)
	categories := make(map[string]int)
	for _, run := range rows {
		var result struct {
			Error struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		_ = json.Unmarshal(run.Output, &result)
		category := classifyFailure(result.Error.Code)
		categories[category]++
		item := errorCase{RunID: run.ID, Operation: run.Operation, Category: category, CreatedAt: run.CreatedAt, DurationMS: run.DurationMS, ErrorCode: result.Error.Code, Message: result.Error.Message, Input: append(json.RawMessage(nil), run.Input...), Output: append(json.RawMessage(nil), run.Output...)}
		if needle == "" || strings.Contains(strings.ToLower(item.Operation+" "+item.ErrorCode+" "+item.Message+" "+string(item.Input)+" "+string(item.Output)), needle) {
			cases = append(cases, item)
		}
	}
	total := len(cases)
	if offset >= total {
		return []errorCase{}, total, categories
	}
	cases = cases[offset:]
	if len(cases) > limit {
		cases = cases[:limit]
	}
	return cases, total, categories
}

func summarizeRuns(rows []runRecord) []runSummary {
	summaries := make([]runSummary, len(rows))
	for i, run := range rows {
		summaries[i] = runSummary{ID: run.ID, Operation: run.Operation, Status: run.Status, CreatedAt: run.CreatedAt, DurationMS: run.DurationMS}
	}
	return summaries
}

func (s *runStore) delete(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.rows[id]; !ok {
		return false
	}
	temporary := s.path + ".tmp"
	file, err := os.OpenFile(temporary, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0600)
	if err != nil {
		return false
	}
	if err = file.Chmod(0600); err == nil {
		for key, run := range s.rows {
			if key == id {
				continue
			}
			var data []byte
			data, err = json.Marshal(runEvent{Action: "put", Run: &run})
			if err != nil {
				break
			}
			if _, err = file.Write(append(data, '\n')); err != nil {
				break
			}
		}
	}
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(temporary, s.path)
	}
	if err != nil {
		_ = os.Remove(temporary)
		return false
	}
	if directory, openErr := os.Open(filepath.Dir(s.path)); openErr == nil {
		_ = directory.Sync()
		_ = directory.Close()
	}
	delete(s.rows, id)
	return true
}

type responseCapture struct {
	header http.Header
	status int
	body   bytes.Buffer
}

func (c *responseCapture) Header() http.Header { return c.header }
func (c *responseCapture) WriteHeader(status int) {
	if c.status == 0 {
		c.status = status
	}
}
func (c *responseCapture) Write(body []byte) (int, error) {
	if c.status == 0 {
		c.status = http.StatusOK
	}
	return c.body.Write(body)
}

func proxyAndRecord(w http.ResponseWriter, req *http.Request, endpoint string, body any, client *http.Client, log *slog.Logger, store *runStore, operation string) {
	started := time.Now()
	capture := &responseCapture{header: make(http.Header)}
	proxyEngine(capture, req, endpoint, body, client, log)
	status := capture.status
	if status == 0 {
		status = http.StatusOK
	}
	payload, marshalErr := json.Marshal(body)
	if store != nil && marshalErr == nil {
		run, err := store.record(operation, payload, capture.body.Bytes(), status, time.Since(started))
		if err != nil {
			log.Error("could not persist execution run", "request_id", req.Context().Value(requestIDKey{}), "error", err)
			capture.header.Set("X-Run-Persistence", "failed")
		} else {
			capture.header.Set("X-Run-ID", run.ID)
		}
	} else if store == nil {
		capture.header.Set("X-Run-Persistence", "unavailable")
	}
	for key, values := range capture.header {
		for _, value := range values {
			w.Header().Add(key, value)
		}
	}
	w.WriteHeader(status)
	_, _ = w.Write(capture.body.Bytes())
}

func queryInt(req *http.Request, key string, fallback, minimum, maximum int) (int, error) {
	value := req.URL.Query().Get(key)
	if value == "" {
		return fallback, nil
	}
	parsed, err := strconv.Atoi(value)
	if err != nil || parsed < minimum || parsed > maximum {
		return 0, errors.New("query parameter is outside its allowed range")
	}
	return parsed, nil
}

func getRun(w http.ResponseWriter, store *runStore, storeErr error, id string) (runRecord, bool) {
	if storeErr != nil || store == nil {
		writeJSON(w, http.StatusServiceUnavailable, errorResponse{Error: "run history is unavailable"})
		return runRecord{}, false
	}
	run, ok := store.get(id)
	if !ok {
		writeJSON(w, http.StatusNotFound, errorResponse{Error: "run not found"})
	}
	return run, ok
}

func runEndpoint(operation string) (string, bool) {
	switch operation {
	case "execute":
		return "/v1/execute", true
	case "solve":
		return "/v1/solve", true
	case "validate":
		return "/v1/validate", true
	case "execute-plan":
		return "/v1/execute-plan", true
	case "verify":
		return "/v1/verify", true
	case "verify-steps":
		return "/v1/verify-steps", true
	case "verify-equation-steps":
		return "/v1/verify-equation-steps", true
	case "compare":
		return "/v1/compare", true
	default:
		return "", false
	}
}

func mustEncode(value any) string {
	data, err := json.Marshal(value)
	if err != nil {
		return "null"
	}
	return string(data)
}
