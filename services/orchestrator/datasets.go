package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const maxBrowsableDatasetBytes = 256 << 20
const maxDatasetRecordBytes = 64 << 10

type datasetDefinition struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Purpose     string `json:"purpose"`
	SourceURL   string `json:"source_url"`
	License     string `json:"license"`
	LicenseNote string `json:"license_note"`
	LicenseURL  string `json:"license_url"`
}

type datasetManifest struct {
	DatasetID string `json:"dataset_id"`
	Revision  string `json:"revision"`
	License   string `json:"license"`
	Split     string `json:"split"`
	Records   int    `json:"records"`
	Generated string `json:"generated_at"`
	Checksum  string `json:"content_sha256"`
}

type datasetSplitInfo struct {
	Name          string `json:"split"`
	Revision      string `json:"revision"`
	RecordCount   int    `json:"record_count"`
	Checksum      string `json:"content_sha256"`
	ChecksumState string `json:"checksum_state"`
}

type datasetInfo struct {
	datasetDefinition
	Availability string             `json:"availability"`
	RecordCount  int                `json:"record_count"`
	Splits       []datasetSplitInfo `json:"splits"`
}

type datasetProblem struct {
	Question                  string         `json:"question"`
	QuestionNormalized        string         `json:"question_normalized"`
	ReferenceAnswer           string         `json:"reference_answer"`
	ReferenceAnswerNormalized string         `json:"reference_answer_normalized"`
	ReferenceExplanation      *string        `json:"reference_explanation"`
	ReferenceEquation         *string        `json:"reference_equation"`
	SourceFields              map[string]any `json:"source_fields"`
	DatasetID                 string         `json:"dataset_id"`
	RecordID                  string         `json:"record_id"`
	Split                     string         `json:"split"`
	OriginalSplit             string         `json:"original_split"`
	Category                  string         `json:"category"`
	SourceURL                 string         `json:"source_url"`
	DatasetRevision           string         `json:"dataset_revision"`
	License                   string         `json:"license"`
	ContentSHA256             string         `json:"content_sha256"`
	ExactNumbers              []string       `json:"exact_numbers"`
	ReferenceExactNumbers     []string       `json:"reference_exact_numbers"`
	Normalization             map[string]any `json:"normalization"`
}

var datasetDefinitions = []datasetDefinition{
	{ID: "orca_math", Name: "Orca-Math", Purpose: "Training and development", SourceURL: "https://huggingface.co/datasets/microsoft/orca-math-word-problems-200k", License: "MIT-marked upstream dataset", LicenseNote: "Review the dataset card and underlying content terms before redistribution or commercial use.", LicenseURL: "https://huggingface.co/datasets/microsoft/orca-math-word-problems-200k"},
	{ID: "gsm8k", Name: "GSM8K", Purpose: "Primary held-out evaluation", SourceURL: "https://huggingface.co/datasets/openai/gsm8k", License: "MIT", LicenseNote: "Preserve attribution and review upstream content terms before redistribution.", LicenseURL: "https://github.com/openai/grade-school-math/blob/master/LICENSE"},
	{ID: "asdiv", Name: "ASDiv", Purpose: "Linguistic and mathematical diversity", SourceURL: "https://github.com/chaochun/nlu-asdiv-dataset", License: "CC BY-NC 4.0", LicenseNote: "Non-commercial use only under the cited terms; review attribution requirements before use.", LicenseURL: "https://github.com/chaochun/nlu-asdiv-dataset#citation"},
	{ID: "svamp", Name: "SVAMP", Purpose: "Robustness against question variations", SourceURL: "https://github.com/arkilpatel/SVAMP", License: "MIT-marked upstream dataset", LicenseNote: "Preserve attribution and review upstream content terms before redistribution or commercial use.", LicenseURL: "https://github.com/arkilpatel/SVAMP/blob/main/LICENSE"},
}

func datasetRoot() string {
	if configured := strings.TrimSpace(os.Getenv("MATH_DATA_DIR")); configured != "" {
		return configured
	}
	working, err := os.Getwd()
	if err != nil {
		return filepath.Join("data", "normalized")
	}
	for current, depth := working, 0; depth < 6; depth++ {
		if info, err := os.Stat(filepath.Join(current, "data_pipeline")); err == nil && info.IsDir() {
			return filepath.Join(current, "data", "normalized")
		}
		parent := filepath.Dir(current)
		if parent == current {
			break
		}
		current = parent
	}
	return filepath.Join(working, "data", "normalized")
}

func listDatasetInfo(root string) []datasetInfo {
	result := make([]datasetInfo, 0, len(datasetDefinitions))
	for _, definition := range datasetDefinitions {
		info := datasetInfo{datasetDefinition: definition, Availability: "not_ingested", Splits: []datasetSplitInfo{}}
		pattern := filepath.Join(root, definition.ID+"-*.manifest.json")
		paths, _ := filepath.Glob(pattern)
		for _, path := range paths {
			data, err := os.ReadFile(path)
			if err != nil || len(data) > 1<<20 {
				continue
			}
			var manifest datasetManifest
			if json.Unmarshal(data, &manifest) != nil || manifest.DatasetID != definition.ID || !validDatasetSplit(manifest.Split) || manifest.Records < 0 {
				continue
			}
			jsonlPath := filepath.Join(root, definition.ID+"-"+manifest.Split+".jsonl")
			stat, err := os.Stat(jsonlPath)
			if err != nil || !stat.Mode().IsRegular() {
				continue
			}
			info.Splits = append(info.Splits, datasetSplitInfo{Name: manifest.Split, Revision: manifest.Revision, RecordCount: manifest.Records, Checksum: manifest.Checksum, ChecksumState: "not_checked"})
			info.RecordCount += manifest.Records
		}
		if len(info.Splits) > 0 {
			info.Availability = "available"
			sort.Slice(info.Splits, func(i, j int) bool { return info.Splits[i].Name < info.Splits[j].Name })
		}
		result = append(result, info)
	}
	return result
}

func getDatasetInfo(root, id string) (datasetInfo, bool) {
	for _, dataset := range listDatasetInfo(root) {
		if dataset.ID == id {
			return dataset, true
		}
	}
	return datasetInfo{}, false
}

func listDatasetProblems(root, id, split, query, category string, limit, offset int) ([]datasetProblem, int, error) {
	dataset, ok := getDatasetInfo(root, id)
	if !ok {
		return nil, 0, errors.New("unknown dataset")
	}
	if dataset.Availability != "available" {
		return []datasetProblem{}, 0, nil
	}
	if !validDatasetSplit(split) && split != "" {
		return nil, 0, errors.New("invalid split")
	}
	if len(query) > 256 {
		return nil, 0, errors.New("search query exceeds 256 bytes")
	}
	query = strings.ToLower(strings.TrimSpace(query))
	result := make([]datasetProblem, 0, limit)
	matched := 0
	for _, splitInfo := range dataset.Splits {
		if split != "" && splitInfo.Name != split {
			continue
		}
		path := filepath.Join(root, id+"-"+splitInfo.Name+".jsonl")
		stat, err := os.Stat(path)
		if err != nil || !stat.Mode().IsRegular() || stat.Size() > maxBrowsableDatasetBytes {
			return nil, 0, fmt.Errorf("local dataset split %s is unavailable or exceeds the browsing limit", splitInfo.Name)
		}
		file, err := os.Open(path)
		if err != nil {
			return nil, 0, fmt.Errorf("open local dataset split: %w", err)
		}
		scanner := bufio.NewScanner(file)
		scanner.Buffer(make([]byte, 4096), maxDatasetRecordBytes)
		for scanner.Scan() {
			var row datasetProblem
			if err := json.Unmarshal(scanner.Bytes(), &row); err != nil {
				_ = file.Close()
				return nil, 0, errors.New("local dataset contains an invalid record")
			}
			if row.DatasetID != id || row.Split != splitInfo.Name || query != "" && !strings.Contains(strings.ToLower(row.Question), query) || category != "" && row.Category != category {
				continue
			}
			if matched >= offset && len(result) < limit {
				result = append(result, row)
			}
			matched++
		}
		scanErr := scanner.Err()
		closeErr := file.Close()
		if scanErr != nil || closeErr != nil {
			return nil, 0, errors.New("could not read local dataset records")
		}
	}
	return result, matched, nil
}

func validDatasetSplit(split string) bool {
	if split == "" || len(split) > 32 {
		return false
	}
	for _, character := range split {
		if (character < 'a' || character > 'z') && (character < 'A' || character > 'Z') && (character < '0' || character > '9') && character != '_' && character != '-' {
			return false
		}
	}
	return true
}
