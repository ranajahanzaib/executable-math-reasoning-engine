from __future__ import annotations
import argparse, json, os, tempfile
from pathlib import Path
from .metrics import paired_accuracy_comparison, score

MAX_PREDICTION_BYTES = 256 * 1024 * 1024
MAX_RECORD_BYTES = 1024 * 1024

def read_predictions(path: Path) -> list[dict]:
    size = path.stat().st_size
    if size > MAX_PREDICTION_BYTES:
        raise ValueError(f"prediction file exceeds {MAX_PREDICTION_BYTES} byte limit")
    rows = []
    with path.open("rb") as stream:
        for line_number, raw in enumerate(stream, 1):
            if len(raw) > MAX_RECORD_BYTES:
                raise ValueError(f"{path}:{line_number}: record exceeds {MAX_RECORD_BYTES} byte limit")
            if not raw.strip():
                continue
            try:
                row = json.loads(raw)
            except (json.JSONDecodeError, UnicodeDecodeError) as error:
                raise ValueError(f"{path}:{line_number}: invalid JSON: {error}") from error
            if not isinstance(row, dict):
                raise ValueError(f"{path}:{line_number}: each JSONL record must be an object")
            rows.append(row)
    return rows

def write_result(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary_name = None
    try:
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as stream:
            temporary_name = stream.name
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary_name, path)
    finally:
        if temporary_name and os.path.exists(temporary_name):
            os.unlink(temporary_name)

def main() -> None:
    parser=argparse.ArgumentParser(description="Score an existing JSONL prediction file. It never generates model predictions.")
    parser.add_argument("--predictions",type=Path,required=False)
    parser.add_argument("--output",type=Path)
    parser.add_argument("--compare",type=Path,help="Paired prediction JSONL for a second model; both files must share example_id values")
    args=parser.parse_args()
    if not args.predictions:
        parser.print_help(); return
    rows=read_predictions(args.predictions)
    result=score(rows); result["prediction_file"]=str(args.predictions)
    if args.compare:
        other=read_predictions(args.compare)
        result["paired_comparison"]=paired_accuracy_comparison(rows,other)
    text=json.dumps(result,indent=2)
    if args.output: write_result(args.output, text+"\n")
    print(text)
if __name__=="__main__": main()
