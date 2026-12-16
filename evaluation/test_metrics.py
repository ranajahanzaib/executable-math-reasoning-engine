import unittest
import tempfile
from pathlib import Path
from evaluation.metrics import numeric, paired_accuracy_comparison, score
from evaluation.run import read_predictions

class MetricTests(unittest.TestCase):
    def test_separates_exact_and_numeric_answer_match(self):
        result=score([{"reference_answer":"3/10","prediction":"0.3","schema_valid":True,"executable":True,"execution_success":True,"latency_ms":10}])
        self.assertEqual(result["exact_answer_accuracy"]["denominator"],1)
        self.assertEqual(result["exact_answer_accuracy"]["count"],0)
        self.assertEqual(result["numeric_equivalence_accuracy"]["count"],1)

    def test_unknown_metrics_have_zero_denominator_not_fabricated_rate(self):
        result=score([{"reference_answer":"4","prediction":"4"}])
        self.assertIsNone(result["independent_verification_coverage"]["rate"])
        self.assertIsNone(result["incorrect_answer_verification_pass_rate"]["rate"])
        self.assertEqual(result["execution_success_rate"]["denominator"],0)

    def test_gsm_style_final_answer(self):
        result=score([{"reference_answer":"42","prediction":"work shown\n#### 42"}])
        self.assertEqual(result["numeric_equivalence_accuracy"]["count"],1)

    def test_annotated_interpretation_localization_and_breakdowns(self):
        result=score([{"dataset_id":"gsm8k","model":"local","category":"fractions","operation_count":2,
            "source_text":"short problem","reference_answer":"1/2","prediction":"0.5","uses_fractions":True,"interpretation_correct":True,
            "labeled_error_category":"Missing quantity","error_category":"Missing quantity",
            "alternative_paths_agree":True}])
        self.assertEqual(result["interpretation_accuracy"]["rate"],1)
        self.assertEqual(result["error_localization_accuracy"]["rate"],1)
        self.assertEqual(result["alternative_path_agreement"]["rate"],1)
        self.assertEqual(result["breakdowns"]["dataset_id"]["gsm8k"]["numeric_equivalence_accuracy"]["count"],1)
        self.assertEqual(result["breakdowns"]["question_length_bucket"]["short"]["examples"],1)
        self.assertEqual(result["breakdowns"]["uses_fractions"]["true"]["examples"],1)

    def test_unannotated_quality_metrics_are_unknown(self):
        result=score([{"reference_answer":"4","prediction":"4"}])
        self.assertIsNone(result["interpretation_accuracy"]["rate"])
        self.assertIsNone(result["error_localization_accuracy"]["rate"])

    def test_answerability_metrics_score_correct_abstention_without_numeric_labels(self):
        result=score([
            {"answer_status":"unanswerable","reference_answer":None,"prediction":None,"abstained":True},
            {"answer_status":"unanswerable","reference_answer":None,"prediction":"12","abstained":False},
            {"answer_status":"answerable","reference_answer":"12","prediction":None,"abstained":True},
        ])
        metrics=result["answerability_metrics"]
        self.assertEqual(metrics["unanswerable_examples"],2)
        self.assertEqual(metrics["correct_unanswerable_abstention_rate"]["denominator"],2)
        self.assertEqual(metrics["correct_unanswerable_abstention_rate"]["count"],1)
        self.assertEqual(metrics["unanswerable_answer_rate"]["rate"],0.5)
        self.assertEqual(metrics["answerable_abstention_rate"]["rate"],1)

    def test_unlabeled_answerability_stays_unknown(self):
        result=score([{"answer_status":"unanswerable","reference_answer":None,"prediction":None}])
        metric=result["answerability_metrics"]
        self.assertEqual(metric["unanswerable_examples"],1)
        self.assertIsNone(metric["correct_unanswerable_abstention_rate"]["rate"])

    def test_numeric_parser_rejects_nonfinite_and_zero_denominator(self):
        self.assertIsNone(numeric("NaN"))
        self.assertIsNone(numeric("Infinity"))
        self.assertIsNone(numeric("1/0"))

    def test_verified_accuracy_denominator_requires_parseable_answers(self):
        result=score([{"reference_answer":"unknown","prediction":"4","independently_verified":True}])
        self.assertEqual(result["verified_answer_accuracy"]["denominator"],0)
        self.assertIsNone(result["verified_answer_accuracy"]["rate"])

    def test_paired_comparison_rejects_duplicate_example_ids(self):
        duplicate=[{"example_id":"x","reference_answer":"1","prediction":"1"}]*2
        with self.assertRaisesRegex(ValueError,"duplicate example_id"):
            paired_accuracy_comparison(duplicate, duplicate)

    def test_prediction_reader_requires_jsonl_objects_and_bounds_records(self):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/"predictions.jsonl"
            path.write_text('[1, 2]\n', encoding="utf-8")
            with self.assertRaisesRegex(ValueError,"must be an object"):
                read_predictions(path)
            path.write_text('{"prediction": 1}\n', encoding="utf-8")
            self.assertEqual(read_predictions(path), [{"prediction": 1}])

    def test_paired_comparison_uses_same_examples_and_reproducible_interval(self):
        a=[{"example_id":"1","reference_answer":"1","prediction":"1"},{"example_id":"2","reference_answer":"2","prediction":"0"}]
        b=[{"example_id":"1","reference_answer":"1","prediction":"0"},{"example_id":"2","reference_answer":"2","prediction":"2"}]
        first=paired_accuracy_comparison(a,b,resamples=500)
        self.assertEqual(first["paired_examples"],2)
        self.assertEqual(first["difference_right_minus_left"],0)
        self.assertEqual(first["confidence_interval_95"],paired_accuracy_comparison(a,b,resamples=500)["confidence_interval_95"])
        with self.assertRaises(ValueError): paired_accuracy_comparison(a,[dict(b[0],reference_answer="9"),b[1]])

if __name__=="__main__": unittest.main()
