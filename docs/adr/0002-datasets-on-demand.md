# ADR 0002: Keep datasets outside Git

**Status:** Accepted

Fetch upstream datasets on demand, retain source fields and checksums, and write local JSONL checkpoints and Parquet artifacts under an ignored data directory. This keeps Git small and makes revisions explicit. ASDiv is tagged non-commercial and is not suitable for commercial training or evaluation absent separate permission.
