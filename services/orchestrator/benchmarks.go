package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	maxBenchmarkLedgerBytes = 64 << 20
	maxBenchmarkExamples    = 10_000
	maxInterpretExamples    = 500
	maxBenchmarkInputBytes  = 16 << 20
	maxActiveBenchmarkJobs  = 100
)

var finalNumber = regexp.MustCompile(`####\s*((?:[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?:/(?:[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?))?)`)
var sha256Format = regexp.MustCompile(`^[a-fA-F0-9]{64}$`)
var idempotencyKeyFormat = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,128}$`)
var errIdempotencyConflict = errors.New("idempotency key was already used with a different request")
var errBenchmarkQueueFull = errors.New("benchmark queue is full")

type benchmarkExample struct {
	ExampleID       string `json:"example_id"`
	Question        string `json:"source_text,omitempty"`
	ReferenceAnswer string `json:"reference_answer"`
	Prediction      string `json:"prediction"`
}

type benchmarkRequest struct {
	Mode            string             `json:"mode,omitempty"`
	DatasetID       string             `json:"dataset_id"`
	Split           string             `json:"split,omitempty"`
	Model           string             `json:"model"`
	Limit           int                `json:"limit,omitempty"`
	Examples        []benchmarkExample `json:"examples"`
	DatasetRevision string             `json:"-"`
	PromptVersion   string             `json:"-"`
	IdempotencyKey  string             `json:"-"`
}

type benchmarkMetrics struct {
	ExamplesReceived       int         `json:"examples_received"`
	EligibleExamples       int         `json:"eligible_answer_examples"`
	ExactCorrect           int         `json:"exact_answer_correct"`
	ExactAccuracy          *float64    `json:"exact_answer_accuracy"`
	NumericCorrect         int         `json:"numeric_equivalence_correct"`
	NumericAccuracy        *float64    `json:"numeric_equivalence_accuracy"`
	NumericCI95            *[2]float64 `json:"numeric_equivalence_confidence_interval_95"`
	TotalLatencyMS         int64       `json:"total_inference_latency_ms,omitempty"`
	AverageLatencyMS       *float64    `json:"average_inference_latency_ms,omitempty"`
	TotalCostUSD           *float64    `json:"total_inference_cost_usd,omitempty"`
	InterpretationFailures int         `json:"interpretation_failures,omitempty"`
	AssumptionReviews      int         `json:"assumption_review_required_count,omitempty"`
	CostEstimateAvailable  bool        `json:"cost_estimate_available"`
}

type benchmarkJob struct {
	ID              string                  `json:"id"`
	DatasetID       string                  `json:"dataset_id"`
	Model           string                  `json:"model"`
	Mode            string                  `json:"mode"`
	Split           string                  `json:"split,omitempty"`
	DatasetRevision string                  `json:"dataset_revision,omitempty"`
	PromptVersion   string                  `json:"prompt_version,omitempty"`
	Status          string                  `json:"status"`
	CreatedAt       time.Time               `json:"created_at"`
	UpdatedAt       time.Time               `json:"updated_at"`
	Progress        int                     `json:"progress"`
	Total           int                     `json:"total"`
	Metrics         *benchmarkMetrics       `json:"metrics,omitempty"`
	Error           string                  `json:"error,omitempty"`
	Examples        []benchmarkExample      `json:"examples,omitempty"`
	Results         map[int]benchmarkResult `json:"results,omitempty"`
	IdempotencyKey  string                  `json:"idempotency_key,omitempty"`
	RequestHash     string                  `json:"request_sha256,omitempty"`
}

type benchmarkResult struct {
	ExampleID                string   `json:"example_id"`
	Prediction               string   `json:"prediction"`
	ExactMatch               bool     `json:"exact_match"`
	NumericEquivalent        bool     `json:"numeric_equivalent"`
	InferenceLatencyMS       int64    `json:"inference_latency_ms"`
	AssumptionReviewRequired bool     `json:"assumption_review_required"`
	InferenceCostUSD         *float64 `json:"inference_cost_usd,omitempty"`
}

type benchmarkEvent struct {
	Action     string               `json:"action"`
	Job        *benchmarkJob        `json:"job,omitempty"`
	ID         string               `json:"id,omitempty"`
	Checkpoint *benchmarkCheckpoint `json:"checkpoint,omitempty"`
}

type benchmarkCheckpoint struct {
	Index     int               `json:"index"`
	Result    benchmarkResult   `json:"result"`
	Progress  int               `json:"progress"`
	UpdatedAt time.Time         `json:"updated_at"`
	Metrics   *benchmarkMetrics `json:"metrics"`
}

type benchmarkStore struct {
	mu               sync.Mutex
	path             string
	jobs             map[string]*benchmarkJob
	cancels          map[string]context.CancelFunc
	workers          chan struct{}
	interpret        func(context.Context, string) (string, int64, *float64, bool, error)
	interpretModel   string
	byIdempotencyKey map[string]string
}

func openBenchmarkStore(path string) (*benchmarkStore, error) {
	if strings.TrimSpace(path) == "" {
		return nil, errors.New("benchmark ledger path is empty")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, err
	}
	f, err := os.OpenFile(path, os.O_RDONLY|os.O_CREATE, 0600)
	if err != nil {
		return nil, err
	}
	if err := f.Chmod(0600); err != nil {
		_ = f.Close()
		return nil, err
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, err
	}
	if info.Size() > maxBenchmarkLedgerBytes {
		_ = f.Close()
		return nil, errors.New("benchmark ledger capacity exceeded")
	}
	s := &benchmarkStore{path: path, jobs: map[string]*benchmarkJob{}, cancels: map[string]context.CancelFunc{}, workers: make(chan struct{}, 2), byIdempotencyKey: map[string]string{}}
	content, err := io.ReadAll(f)
	closeErr := f.Close()
	if err != nil {
		return nil, err
	}
	if closeErr != nil {
		return nil, closeErr
	}
	if len(content) > 0 && content[len(content)-1] != '\n' {
		validLength := bytes.LastIndexByte(content, '\n') + 1
		repair, openErr := os.OpenFile(path, os.O_WRONLY, 0600)
		if openErr != nil {
			return nil, openErr
		}
		openErr = repair.Truncate(int64(validLength))
		if openErr == nil {
			openErr = repair.Sync()
		}
		closeErr = repair.Close()
		if openErr != nil {
			return nil, openErr
		}
		if closeErr != nil {
			return nil, closeErr
		}
		content = content[:validLength]
	}
	scanner := bufio.NewScanner(bytes.NewReader(content))
	scanner.Buffer(make([]byte, 4096), maxBenchmarkLedgerBytes)
	for scanner.Scan() {
		var event benchmarkEvent
		if err := json.Unmarshal(scanner.Bytes(), &event); err != nil {
			return nil, fmt.Errorf("invalid benchmark ledger event: %w", err)
		}
		switch event.Action {
		case "put":
			if event.Job == nil || event.Job.ID == "" {
				return nil, errors.New("invalid benchmark ledger event")
			}
			if previous := s.jobs[event.Job.ID]; previous != nil {
				if len(event.Job.Examples) == 0 {
					event.Job.Examples = previous.Examples
				}
				if len(event.Job.Results) == 0 {
					event.Job.Results = previous.Results
				}
			}
			s.jobs[event.Job.ID] = event.Job
			if event.Job.IdempotencyKey != "" {
				s.byIdempotencyKey[event.Job.IdempotencyKey] = event.Job.ID
			}
		case "checkpoint":
			job, checkpoint := s.jobs[event.ID], event.Checkpoint
			if job == nil || checkpoint == nil || checkpoint.Metrics == nil || checkpoint.Index < 0 || checkpoint.Index >= job.Total || checkpoint.Progress != checkpoint.Index+1 || len(checkpoint.Result.Prediction) > 4096 {
				return nil, errors.New("invalid benchmark checkpoint event")
			}
			if job.Results == nil {
				job.Results = map[int]benchmarkResult{}
			}
			job.Results[checkpoint.Index], job.Progress, job.Metrics, job.UpdatedAt = checkpoint.Result, checkpoint.Progress, checkpoint.Metrics, checkpoint.UpdatedAt
		default:
			return nil, fmt.Errorf("unknown benchmark ledger action %q", event.Action)
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, err
	}
	for _, job := range s.jobs {
		if job.Status == "running" {
			job.Status = "queued"
			job.UpdatedAt = time.Now().UTC()
		}
		if job.Status == "queued" && len(job.Examples) == job.Total {
			_ = s.appendLocked(job, false)
		}
	}
	return s, nil
}

func (s *benchmarkStore) resumeQueued() {
	s.mu.Lock()
	ids := make([]string, 0, len(s.jobs))
	for id, job := range s.jobs {
		if job.Status == "queued" && len(job.Examples) == job.Total {
			ids = append(ids, id)
		}
	}
	s.mu.Unlock()
	for _, id := range ids {
		s.start(id)
	}
}

func (s *benchmarkStore) appendLocked(job *benchmarkJob, includeExamples bool) error {
	persisted := *job
	if !includeExamples {
		persisted.Examples = nil
	}
	persisted.Results = nil
	data, err := json.Marshal(benchmarkEvent{Action: "put", Job: &persisted})
	if err != nil {
		return err
	}
	info, err := os.Stat(s.path)
	if err != nil {
		return err
	}
	if info.Size()+int64(len(data)+1) > maxBenchmarkLedgerBytes {
		return errors.New("benchmark ledger capacity reached")
	}
	f, err := os.OpenFile(s.path, os.O_WRONLY|os.O_APPEND, 0600)
	if err != nil {
		return err
	}
	_, err = f.Write(append(data, '\n'))
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	return closeErr
}

func (s *benchmarkStore) checkpointLocked(job *benchmarkJob, index int, result benchmarkResult, metrics *benchmarkMetrics) error {
	checkpoint := benchmarkCheckpoint{Index: index, Result: result, Progress: index + 1, UpdatedAt: time.Now().UTC(), Metrics: metrics}
	event := benchmarkEvent{Action: "checkpoint", ID: job.ID, Checkpoint: &checkpoint}
	data, err := json.Marshal(event)
	if err != nil {
		return err
	}
	info, err := os.Stat(s.path)
	if err != nil {
		return err
	}
	if info.Size()+int64(len(data)+1) > maxBenchmarkLedgerBytes {
		return errors.New("benchmark ledger capacity reached")
	}
	f, err := os.OpenFile(s.path, os.O_WRONLY|os.O_APPEND, 0600)
	if err != nil {
		return err
	}
	_, err = f.Write(append(data, '\n'))
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	return closeErr
}

func cloneBenchmarkResults(results map[int]benchmarkResult) map[int]benchmarkResult {
	cloned := make(map[int]benchmarkResult, len(results))
	for index, result := range results {
		cloned[index] = result
	}
	return cloned
}

func (s *benchmarkStore) create(input benchmarkRequest) (benchmarkJob, error) {
	var result benchmarkJob
	if input.IdempotencyKey != "" && !idempotencyKeyFormat.MatchString(input.IdempotencyKey) {
		return result, errors.New("invalid Idempotency-Key; use 1 to 128 letters, digits, dots, dashes, underscores, or colons")
	}
	if strings.TrimSpace(input.DatasetID) == "" || len(input.DatasetID) > 128 || strings.TrimSpace(input.Model) == "" || len(input.Model) > 128 || len(input.Examples) == 0 || len(input.Examples) > maxBenchmarkExamples {
		return result, errors.New("dataset_id, model, and 1 to 10000 examples are required")
	}
	mode := input.Mode
	if mode == "" {
		mode = "score_predictions"
	}
	input.Mode = mode
	if mode != "score_predictions" && mode != "interpretation" {
		return result, errors.New("unsupported benchmark mode")
	}
	seen := map[string]bool{}
	for _, row := range input.Examples {
		if strings.TrimSpace(row.ExampleID) == "" || len(row.ExampleID) > 256 || len(row.ReferenceAnswer) > 4096 || len(row.Prediction) > 64*1024 || (mode == "interpretation" && (strings.TrimSpace(row.Question) == "" || len(row.Question) > 4096)) {
			return result, errors.New("benchmark example fields are invalid or too large")
		}
		if seen[row.ExampleID] {
			return result, errors.New("benchmark example_id values must be unique")
		}
		seen[row.ExampleID] = true
	}
	var randomID [16]byte
	if _, err := rand.Read(randomID[:]); err != nil {
		return result, err
	}
	fingerprintData, err := json.Marshal(struct {
		Request  benchmarkRequest
		Revision string
		Prompt   string
	}{input, input.DatasetRevision, input.PromptVersion})
	if err != nil {
		return result, err
	}
	fingerprintBytes := sha256.Sum256(fingerprintData)
	fingerprint := hex.EncodeToString(fingerprintBytes[:])
	now := time.Now().UTC()
	job := &benchmarkJob{ID: hex.EncodeToString(randomID[:]), DatasetID: input.DatasetID, Model: input.Model, Mode: mode, Split: input.Split, DatasetRevision: input.DatasetRevision, PromptVersion: input.PromptVersion, Status: "queued", CreatedAt: now, UpdatedAt: now, Total: len(input.Examples), Examples: append([]benchmarkExample(nil), input.Examples...), IdempotencyKey: input.IdempotencyKey, RequestHash: fingerprint}
	s.mu.Lock()
	defer s.mu.Unlock()
	if input.IdempotencyKey != "" {
		if existingID := s.byIdempotencyKey[input.IdempotencyKey]; existingID != "" {
			existing := s.jobs[existingID]
			if existing == nil || existing.RequestHash != fingerprint {
				return result, errIdempotencyConflict
			}
			return *existing, nil
		}
	}
	active := 0
	for _, existing := range s.jobs {
		if existing.Status == "queued" || existing.Status == "running" {
			active++
		}
	}
	if active >= maxActiveBenchmarkJobs {
		return result, errBenchmarkQueueFull
	}
	if err := s.appendLocked(job, true); err != nil {
		return result, err
	}
	s.jobs[job.ID] = job
	if input.IdempotencyKey != "" {
		s.byIdempotencyKey[input.IdempotencyKey] = job.ID
	}
	return *job, nil
}

func (s *benchmarkStore) start(id string) {
	select {
	case s.workers <- struct{}{}:
	default:
		return
	}
	s.mu.Lock()
	job := s.jobs[id]
	if job == nil || job.Status != "queued" {
		s.mu.Unlock()
		<-s.workers
		return
	}
	if job.Mode == "interpretation" && (s.interpret == nil || job.Model != s.interpretModel) {
		job.Status, job.Error, job.UpdatedAt = "failed", "configured model does not match the queued benchmark", time.Now().UTC()
		_ = s.appendLocked(job, false)
		s.mu.Unlock()
		<-s.workers
		s.startNextQueued()
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.cancels[id] = cancel
	job.Status, job.UpdatedAt = "running", time.Now().UTC()
	if err := s.appendLocked(job, false); err != nil {
		job.Status, job.Error = "failed", "could not persist benchmark start"
		delete(s.cancels, id)
		s.mu.Unlock()
		cancel()
		<-s.workers
		s.startNextQueued()
		return
	}
	copyJob := *job
	if job.Results != nil {
		copyJob.Results = cloneBenchmarkResults(job.Results)
	}
	if job.Metrics != nil {
		metrics := *job.Metrics
		copyJob.Metrics = &metrics
	}
	s.mu.Unlock()
	go s.execute(ctx, copyJob)
}

func (s *benchmarkStore) execute(ctx context.Context, snapshot benchmarkJob) {
	metrics := benchmarkMetrics{ExamplesReceived: len(snapshot.Examples)}
	totalCost, costKnown := 0.0, true
	if snapshot.Mode == "interpretation" && snapshot.Metrics != nil {
		metrics = *snapshot.Metrics
		metrics.ExamplesReceived = len(snapshot.Examples)
		costKnown = metrics.CostEstimateAvailable
		if metrics.TotalCostUSD != nil {
			totalCost = *metrics.TotalCostUSD
		}
	}
	for index, row := range snapshot.Examples {
		if snapshot.Mode == "interpretation" {
			if _, alreadyCompleted := snapshot.Results[index]; alreadyCompleted {
				continue
			}
		}
		resultRecord := benchmarkResult{ExampleID: row.ExampleID}
		select {
		case <-ctx.Done():
			s.noteProgress(snapshot.ID, index)
			s.finish(snapshot.ID, "cancelled", &metrics, "")
			return
		default:
		}
		if snapshot.Mode == "interpretation" {
			if row.ReferenceAnswer != "" {
				metrics.EligibleExamples++
			}
			if s.interpret == nil {
				s.finish(snapshot.ID, "failed", &metrics, "model interpretation is unavailable")
				return
			}
			answer, duration, cost, assumptionReview, err := s.interpret(ctx, row.Question)
			resultRecord.InferenceLatencyMS, resultRecord.InferenceCostUSD, resultRecord.AssumptionReviewRequired = duration, cost, assumptionReview
			metrics.TotalLatencyMS += duration
			if cost == nil || *cost < 0 || math.IsInf(*cost, 0) || math.IsNaN(*cost) {
				costKnown = false
			} else {
				totalCost += *cost
			}
			if costKnown {
				metrics.TotalCostUSD = &totalCost
			} else {
				metrics.TotalCostUSD = nil
			}
			metrics.CostEstimateAvailable = costKnown
			if err != nil {
				metrics.InterpretationFailures++
				s.noteProgress(snapshot.ID, index+1)
				if ctx.Err() != nil {
					s.finish(snapshot.ID, "cancelled", &metrics, "")
					return
				}
				s.finish(snapshot.ID, "failed", &metrics, "model interpretation or MathIR validation failed")
				return
			}
			if assumptionReview {
				metrics.AssumptionReviews++
			}
			row.Prediction = answer
			resultRecord.Prediction = answer
		}
		if snapshot.Mode != "interpretation" && row.ReferenceAnswer != "" && row.Prediction != "" {
			metrics.EligibleExamples++
		}
		if row.ReferenceAnswer != "" && row.Prediction != "" {
			if strings.TrimSpace(row.ReferenceAnswer) == strings.TrimSpace(row.Prediction) {
				metrics.ExactCorrect++
				resultRecord.ExactMatch = true
			}
			ref, pred := benchmarkNumber(row.ReferenceAnswer), benchmarkNumber(row.Prediction)
			if ref != nil && pred != nil && ref.Cmp(pred) == 0 {
				metrics.NumericCorrect++
				resultRecord.NumericEquivalent = true
			}
		}
		if snapshot.Mode == "interpretation" {
			s.mu.Lock()
			current := s.jobs[snapshot.ID]
			if current != nil && current.Status == "running" {
				savedMetrics := metrics
				if err := s.checkpointLocked(current, index, resultRecord, &savedMetrics); err != nil {
					current.Status, current.Error, current.Metrics, current.UpdatedAt = "failed", "could not persist benchmark checkpoint", &savedMetrics, time.Now().UTC()
					_ = s.appendLocked(current, false)
					delete(s.cancels, snapshot.ID)
					s.mu.Unlock()
					<-s.workers
					s.startNextQueued()
					return
				}
				if current.Results == nil {
					current.Results = map[int]benchmarkResult{}
				}
				current.Results[index], current.Progress, current.Metrics, current.UpdatedAt = resultRecord, index+1, &savedMetrics, time.Now().UTC()
			}
			s.mu.Unlock()
		} else {
			s.mu.Lock()
			if current := s.jobs[snapshot.ID]; current != nil && current.Status == "running" {
				current.Progress, current.UpdatedAt = index+1, time.Now().UTC()
				if (index+1)%25 == 0 || index+1 == len(snapshot.Examples) {
					if err := s.appendLocked(current, false); err != nil {
						current.Status, current.Error = "failed", "could not persist benchmark progress"
						current.UpdatedAt = time.Now().UTC()
						_ = s.appendLocked(current, false)
						delete(s.cancels, snapshot.ID)
						s.mu.Unlock()
						<-s.workers
						s.startNextQueued()
						return
					}
				}
			}
			s.mu.Unlock()
		}
	}
	if metrics.EligibleExamples > 0 {
		rate := float64(metrics.NumericCorrect) / float64(metrics.EligibleExamples)
		metrics.NumericAccuracy = &rate
		exactRate := float64(metrics.ExactCorrect) / float64(metrics.EligibleExamples)
		metrics.ExactAccuracy = &exactRate
		interval := wilsonInterval(metrics.NumericCorrect, metrics.EligibleExamples)
		metrics.NumericCI95 = &interval
		if snapshot.Mode == "interpretation" {
			average := float64(metrics.TotalLatencyMS) / float64(metrics.EligibleExamples)
			metrics.AverageLatencyMS = &average
		}
	}
	if snapshot.Mode == "interpretation" && costKnown {
		metrics.TotalCostUSD = &totalCost
	}
	s.finish(snapshot.ID, "completed", &metrics, "")
}

func (s *benchmarkStore) noteProgress(id string, progress int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if job := s.jobs[id]; job != nil && job.Status == "running" {
		job.Progress, job.UpdatedAt = progress, time.Now().UTC()
		_ = s.appendLocked(job, false)
	}
}

func wilsonInterval(successes, total int) [2]float64 {
	if total <= 0 {
		return [2]float64{}
	}
	const z = 1.959963984540054
	p := float64(successes) / float64(total)
	n := float64(total)
	d := 1 + z*z/n
	center := (p + z*z/(2*n)) / d
	margin := z * math.Sqrt((p*(1-p)/n)+(z*z/(4*n*n))) / d
	return [2]float64{math.Max(0, center-margin), math.Min(1, center+margin)}
}

func (s *benchmarkStore) finish(id, status string, metrics *benchmarkMetrics, message string) {
	s.mu.Lock()
	job := s.jobs[id]
	if job == nil || job.Status != "running" {
		s.mu.Unlock()
		return
	}
	job.Status, job.Metrics, job.Error, job.UpdatedAt = status, metrics, message, time.Now().UTC()
	if status == "completed" {
		job.Progress = job.Total
	}
	if err := s.appendLocked(job, false); err != nil {
		job.Status, job.Error = "failed", "could not persist benchmark completion"
		job.UpdatedAt = time.Now().UTC()
		_ = s.appendLocked(job, false)
	}
	if cancel := s.cancels[id]; cancel != nil {
		cancel()
	}
	delete(s.cancels, id)
	s.mu.Unlock()
	<-s.workers
	s.startNextQueued()
}

func (s *benchmarkStore) startNextQueued() {
	s.mu.Lock()
	var next string
	for id, job := range s.jobs {
		if job.Status == "queued" {
			next = id
			break
		}
	}
	s.mu.Unlock()
	if next != "" {
		s.start(next)
	}
}

func (s *benchmarkStore) get(id string) (benchmarkJob, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	job, ok := s.jobs[id]
	if !ok {
		return benchmarkJob{}, false
	}
	copy := *job
	copy.Examples = nil
	if job.Results != nil {
		copy.Results = cloneBenchmarkResults(job.Results)
	}
	if job.Metrics != nil {
		metrics := *job.Metrics
		copy.Metrics = &metrics
	}
	return copy, true
}

func (s *benchmarkStore) list(limit, offset int) ([]benchmarkJob, int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows := make([]benchmarkJob, 0, len(s.jobs))
	for _, job := range s.jobs {
		copy := *job
		copy.Examples = nil
		copy.Results = nil
		rows = append(rows, copy)
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].CreatedAt.After(rows[j].CreatedAt) })
	total := len(rows)
	if offset >= total {
		return []benchmarkJob{}, total
	}
	rows = rows[offset:]
	if len(rows) > limit {
		rows = rows[:limit]
	}
	return rows, total
}

func (s *benchmarkStore) cancel(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	job := s.jobs[id]
	if job == nil || (job.Status != "queued" && job.Status != "running") {
		return false
	}
	if cancel := s.cancels[id]; cancel != nil {
		cancel()
	}
	if job.Status == "queued" {
		job.Status, job.UpdatedAt = "cancelled", time.Now().UTC()
		_ = s.appendLocked(job, false)
	}
	return true
}

func benchmarkNumber(value string) *big.Rat {
	value = strings.TrimSpace(value)
	if match := finalNumber.FindStringSubmatch(value); len(match) == 2 {
		value = match[1]
	}
	if number, ok := new(big.Rat).SetString(strings.ReplaceAll(value, ",", "")); ok {
		return number
	}
	return nil
}

func loadLocalBenchmarkQuestions(root, datasetID, split string, limit int) ([]benchmarkExample, string, error) {
	if limit < 1 || limit > maxInterpretExamples {
		return nil, "", errors.New("interpretation benchmark limit must be between 1 and 500")
	}
	if !validDatasetSplit(split) {
		return nil, "", errors.New("interpretation benchmark requires a valid local dataset split")
	}
	info, ok := getDatasetInfo(root, datasetID)
	if !ok || info.Availability != "available" {
		return nil, "", errors.New("dataset is not available locally; ingest a bounded sample first")
	}
	var revision string
	var expectedChecksum string
	for _, item := range info.Splits {
		if item.Name == split {
			revision = item.Revision
			expectedChecksum = item.Checksum
		}
	}
	if revision == "" {
		return nil, "", errors.New("requested dataset split is not available locally")
	}
	path := filepath.Join(root, datasetID+"-"+split+".jsonl")
	stat, err := os.Stat(path)
	if err != nil || !stat.Mode().IsRegular() || stat.Size() > maxBrowsableDatasetBytes {
		return nil, "", errors.New("local dataset split is unavailable or exceeds the 256 MiB limit")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, "", errors.New("could not open local dataset split")
	}
	defer f.Close()
	if !sha256Format.MatchString(expectedChecksum) {
		return nil, "", errors.New("local split has no valid manifest checksum")
	}
	hasher := sha256.New()
	scanner := bufio.NewScanner(io.TeeReader(f, hasher))
	scanner.Buffer(make([]byte, 4096), maxDatasetRecordBytes)
	rows := make([]benchmarkExample, 0, limit)
	for scanner.Scan() {
		if len(rows) == limit {
			continue
		}
		var record datasetProblem
		if json.Unmarshal(scanner.Bytes(), &record) != nil {
			return nil, "", errors.New("local dataset contains an invalid record")
		}
		if record.DatasetID != datasetID || record.Split != split {
			return nil, "", errors.New("local dataset record provenance does not match the selected split")
		}
		if record.Question == "" || record.ReferenceAnswer == "" {
			continue
		}
		if len(record.Question) > 4096 {
			continue
		}
		rows = append(rows, benchmarkExample{ExampleID: record.RecordID, Question: record.Question, ReferenceAnswer: record.ReferenceAnswer})
		if len(rows) == limit {
			break
		}
	}
	if scanner.Err() != nil {
		return nil, "", errors.New("local dataset record exceeds the 64 KiB record limit")
	}
	if !strings.EqualFold(hex.EncodeToString(hasher.Sum(nil)), expectedChecksum) {
		return nil, "", errors.New("local dataset checksum does not match its manifest")
	}
	if len(rows) == 0 {
		return nil, "", errors.New("local split has no eligible questions within the source-length limit")
	}
	return rows, revision, nil
}

func benchmarkInterpreter(handler http.Handler) func(context.Context, string) (string, int64, *float64, bool, error) {
	return func(ctx context.Context, question string) (string, int64, *float64, bool, error) {
		payload, err := json.Marshal(interpretRequest{SourceText: question})
		if err != nil {
			return "", 0, nil, false, err
		}
		request := httptest.NewRequest(http.MethodPost, "/api/v1/problems/interpret", bytes.NewReader(payload)).WithContext(ctx)
		request.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		started := time.Now()
		handler.ServeHTTP(response, request)
		duration := time.Since(started).Milliseconds()
		if response.Code != http.StatusOK || response.Body.Len() > maxInterpretResponseBytes {
			return "", duration, nil, false, errors.New("interpretation failed")
		}
		var result struct {
			Preflight struct {
				ResultExact              string `json:"result_exact"`
				AssumptionReviewRequired bool   `json:"assumption_review_required"`
			} `json:"preflight"`
			EstimatedCost *float64 `json:"estimated_cost_usd"`
		}
		if json.Unmarshal(response.Body.Bytes(), &result) != nil || result.Preflight.ResultExact == "" || len(result.Preflight.ResultExact) > 4096 {
			return "", duration, nil, false, errors.New("interpretation returned no validated exact result")
		}
		return result.Preflight.ResultExact, duration, result.EstimatedCost, result.Preflight.AssumptionReviewRequired, nil
	}
}
