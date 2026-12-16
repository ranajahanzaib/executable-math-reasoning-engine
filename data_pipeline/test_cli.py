import unittest
import json
import sys
import tempfile
import types
from argparse import Namespace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from data_pipeline import cli
from data_pipeline.cli import MAX_HF_DATASET_BYTES, MAX_SOURCE_BYTES, asdiv_records, fetch, gsm8k_reference, hf_records, preflight_hf_dataset_size, record, source_revision_url, svamp_records

class DatasetRecordTests(unittest.TestCase):
    def test_provenance_and_normalization_are_retained_separately(self):
        row=record("gsm8k","sample-1","test","  Add 0.1 and 0.2.  ","  #### 0.3  ",revision="abc123")
        self.assertEqual(row["question"],"  Add 0.1 and 0.2.  ")
        self.assertEqual(row["question_normalized"],"Add 0.1 and 0.2.")
        self.assertEqual(row["reference_answer"],"  #### 0.3  ")
        self.assertEqual(row["reference_answer_normalized"],"#### 0.3")
        self.assertEqual(row["original_split"],"test")
        self.assertEqual(row["dataset_revision"],"abc123")
        self.assertEqual(len(row["content_sha256"]),64)
        self.assertEqual(row["reference_exact_numbers"],["0.3"])

    def test_gsm8k_answer_marker_separates_answer_from_worked_solution(self):
        final, explanation, status = gsm8k_reference("48/2 = 24\n#### 24")
        self.assertEqual(final, "24")
        self.assertEqual(explanation, "48/2 = 24\n#### 24")
        self.assertEqual(status, "hash_delimited_final_answer")
        fallback, _, status = gsm8k_reference("solution without a final marker")
        self.assertEqual(fallback, "solution without a final marker")
        self.assertEqual(status, "full_solution_fallback")

    def test_hugging_face_adapters_preserve_or_extract_answer_fields(self):
        orca_load = lambda *_args, **_kwargs: [{"question": "How many?", "answer": "There are 8."}]
        with patch.dict(sys.modules, {"datasets": SimpleNamespace(load_dataset=orca_load)}):
            orca = next(hf_records("microsoft/orca-math-word-problems-200k", "train", "orca_math", "rev-a"))
        self.assertEqual(orca["reference_answer"], "There are 8.")
        self.assertEqual(orca["reference_explanation"], "There are 8.")
        self.assertEqual(orca["normalization"]["answer_extraction"], "not_attempted")

        gsm_load = lambda *_args, **_kwargs: [{"question": "How many?", "answer": "First 3+4=7.\n#### 7"}]
        with patch.dict(sys.modules, {"datasets": SimpleNamespace(load_dataset=gsm_load)}):
            gsm = next(hf_records("openai/gsm8k", "test", "gsm8k", "rev-b"))
        self.assertEqual(gsm["reference_answer"], "7")
        self.assertIn("First 3+4=7", gsm["reference_explanation"])
        self.assertEqual(gsm["dataset_revision"], "rev-b")

    def test_asdiv_adapter_preserves_body_formula_and_source_attributes(self):
        xml = b'''<Root><Problem ID="nluds-0001" Grade="1" Source="https://example.test"><Body>Seven red apples and two green apples are in a basket.</Body><Question>How many apples are there?</Question><Solution-Type>Addition</Solution-Type><Answer>9 apples</Answer><Formula>7+2=9</Formula></Problem></Root>'''
        with patch("data_pipeline.cli.fetch", return_value=xml) as mocked:
            row = next(asdiv_records("abc123"))
        self.assertIn("seven red apples", row["question"].lower())
        self.assertIn("How many apples", row["question"])
        self.assertEqual(row["reference_answer"], "9 apples")
        self.assertEqual(row["reference_equation"], "7+2=9")
        self.assertEqual(row["source_fields"]["solution_type"], "Addition")
        self.assertEqual(row["source_fields"]["grade"], "1")
        self.assertEqual(row["category"], "arithmetic")
        self.assertIn("abc123", mocked.call_args.args[0])

    def test_svamp_adapter_preserves_source_type_and_uses_revision(self):
        source = [{"ID": "chal-70", "Body": "Olivia spent 78 dollars.", "Question": "How much with 33 left?", "Equation": "78 + 33", "Answer": 111.0, "Type": "Addition"}]
        with patch("data_pipeline.cli.fetch", return_value=json.dumps(source).encode()) as mocked:
            row = next(svamp_records("a1b2c3"))
        self.assertEqual(row["record_id"], "chal-70")
        self.assertEqual(row["split"], "test")
        self.assertEqual(row["original_split"], "test")
        self.assertEqual(row["reference_answer"], "111.0")
        self.assertEqual(row["source_fields"]["type"], "Addition")
        self.assertEqual(row["category"], "arithmetic")
        self.assertIn("a1b2c3", mocked.call_args.args[0])

    def test_raw_source_revision_is_pinned_and_rejects_path_traversal(self):
        self.assertEqual(source_revision_url("asdiv", "abc123"), "https://raw.githubusercontent.com/chaochun/nlu-asdiv-dataset/abc123/dataset/ASDiv.xml")
        with self.assertRaisesRegex(ValueError, "revision"):
            source_revision_url("svamp", "../../private")

    def test_hugging_face_metadata_preflight_enforces_five_gib_limit(self):
        class Response:
            headers = {"Content-Length": "64"}
            def __init__(self, data): self.data = data
            def __enter__(self): return self
            def __exit__(self, *_): pass
            def read(self, _size): return self.data

        small = json.dumps([{"type": "file", "path": "data/train-000.parquet", "size": 1024}]).encode()
        with patch("data_pipeline.cli.urllib.request.urlopen", return_value=Response(small)) as mocked:
            self.assertEqual(preflight_hf_dataset_size("openai/gsm8k", "abc123"), 1024)
        self.assertIn("abc123", mocked.call_args.args[0].full_url)

        large = json.dumps([{"type": "file", "path": "data/train.parquet", "size": MAX_HF_DATASET_BYTES + 1}]).encode()
        with patch("data_pipeline.cli.urllib.request.urlopen", return_value=Response(large)):
            with self.assertRaisesRegex(ValueError, "5 GiB"):
                preflight_hf_dataset_size("microsoft/orca-math-word-problems-200k", "abc123")

    def test_gsm8k_ingestion_uses_selected_split_in_output_and_manifest(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            output = root / "data" / "normalized"
            output.mkdir(parents=True)
            pa = types.ModuleType("pyarrow")
            pa.Table = SimpleNamespace(from_pylist=lambda rows: SimpleNamespace(schema="sample"))
            parquet = types.ModuleType("pyarrow.parquet")
            class Writer:
                def __init__(self, path, _schema): self.path = Path(path); self.path.touch()
                def write_table(self, _table): pass
                def close(self): pass
            parquet.ParquetWriter = Writer
            pa.parquet = parquet
            duckdb = types.ModuleType("duckdb")
            duckdb.connect = lambda _path: SimpleNamespace(execute=lambda _query: None, close=lambda: None)
            row = record("gsm8k", "row-1", "test", "How many?", "7", explanation="#### 7", revision="abc123", source_split="test")
            with patch.object(cli, "ROOT", root), patch.object(cli, "OUT", output), patch.object(cli, "hf_records", return_value=[row]), patch.object(cli, "preflight_hf_dataset_size", return_value=1024), patch.dict(sys.modules, {"pyarrow": pa, "pyarrow.parquet": parquet, "duckdb": duckdb}):
                cli.run(Namespace(dataset="gsm8k", split="test", revision="abc123", max_records=1))
            manifest = json.loads((output / "gsm8k-test.manifest.json").read_text())
            self.assertEqual(manifest["split"], "test")
            self.assertEqual(manifest["records"], 1)
            self.assertTrue((output / "gsm8k-test.parquet").exists())
            self.assertTrue((output / "gsm8k-test.jsonl").exists())

    def test_download_guard_rejects_oversized_declared_source(self):
        class Response:
            headers = {"Content-Length": str(MAX_SOURCE_BYTES + 1)}
            def __enter__(self): return self
            def __exit__(self, *_): pass

        with patch("data_pipeline.cli.urllib.request.urlopen", return_value=Response()):
            with self.assertRaisesRegex(ValueError, "download limit"):
                fetch("https://example.test/large.json")

    def test_download_guard_stops_unknown_length_source(self):
        class Response:
            headers = {}
            def __init__(self): self.remaining = MAX_SOURCE_BYTES + 1
            def __enter__(self): return self
            def __exit__(self, *_): pass
            def read(self, size):
                if not self.remaining: return b""
                amount = min(size, self.remaining)
                self.remaining -= amount
                return b"x" * amount

        with patch("data_pipeline.cli.urllib.request.urlopen", return_value=Response()):
            with self.assertRaisesRegex(ValueError, "download limit"):
                fetch("https://example.test/chunked.json")

if __name__=="__main__": unittest.main()
