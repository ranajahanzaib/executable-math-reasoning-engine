import unittest
import json
from fractions import Fraction
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread
from evaluation.robustness import generate_cases, generate_word_problem_cases, validate_with_engine


class RobustnessGeneratorTests(unittest.TestCase):
    def test_generation_is_reproducible_and_exact(self):
        first = generate_cases(seed=13, count=40)
        self.assertEqual(first, generate_cases(seed=13, count=40))
        self.assertEqual(len(first), 40)
        for row in first:
            self.assertEqual(row["oracle"], "Python fractions.Fraction exact arithmetic")
            self.assertTrue(row["reference_answer"])

    def test_seed_changes_inputs_and_invalid_counts_fail(self):
        self.assertNotEqual(generate_cases(2, 8), generate_cases(3, 8))
        with self.assertRaises(ValueError):
            generate_cases(0, 0)

    def test_word_problem_transformations_are_reproducible_and_explicitly_labeled(self):
        first = generate_word_problem_cases(seed=9, count=22)
        self.assertEqual(first, generate_word_problem_cases(seed=9, count=22))
        self.assertEqual(len(first), 22)
        names = {row["transformation"] for row in first}
        self.assertEqual(names, {"changed_quantities", "reordered_sentences", "paraphrased_question", "distractor_quantity", "irrelevant_information", "changed_relationship", "negation", "unit_substitution", "boundary_value", "contradictory_constraints", "missing_information"})
        for row in first:
            self.assertIn(row["answer_status"], {"answerable", "unanswerable"})
            if row["answer_status"] == "answerable":
                self.assertIsInstance(row["oracle_expression"], str)
                self.assertIsInstance(row["reference_answer"], str)
                self.assertIn("fractions.Fraction", row["oracle"])
            else:
                self.assertIsNone(row["reference_answer"])
                self.assertNotIn("oracle_expression", row)
                self.assertIn(row["transformation"], {"contradictory_constraints", "missing_information"})
        boundary = [row for row in generate_word_problem_cases(seed=9, count=33) if row["transformation"] == "boundary_value"]
        self.assertIn("0", [row["reference_answer"] for row in boundary])

    def test_word_problem_engine_validation_skips_unanswerable_cases(self):
        cases = generate_word_problem_cases(seed=2, count=11)
        answers = {row["oracle_expression"]: row["reference_answer"] for row in cases if row["answer_status"] == "answerable"}
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                expression = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                exact = answers.get(expression["expression"], "0")
                self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers()
                self.wfile.write(json.dumps({"result": {"exact": exact}}).encode())
            def log_message(self, *_args): pass
        server = HTTPServer(("127.0.0.1", 0), Handler)
        thread = Thread(target=server.serve_forever, daemon=True); thread.start()
        try:
            validated = validate_with_engine(cases, f"http://127.0.0.1:{server.server_port}")
            self.assertTrue(all(row.get("engine_validated") for row in validated if row["answer_status"] == "answerable"))
            self.assertTrue(all(row.get("engine_validated") is False for row in validated if row["answer_status"] == "unanswerable"))
            bad = dict(cases[0], reference_answer="999")
            with self.assertRaises(ValueError): validate_with_engine([bad], f"http://127.0.0.1:{server.server_port}")
        finally:
            server.shutdown(); thread.join(); server.server_close()

    def test_engine_crosscheck_marks_only_matching_labels(self):
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                size = int(self.headers["Content-Length"])
                expression = json.loads(self.rfile.read(size))["expression"]
                left, operator, right = expression.split()
                a, b = int(left), int(right)
                value = {"+": Fraction(a+b), "-": Fraction(a-b), "*": Fraction(a*b), "/": Fraction(a,b)}[operator]
                exact = str(value.numerator) if value.denominator == 1 else f"{value.numerator}/{value.denominator}"
                self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers()
                self.wfile.write(json.dumps({"result": {"exact": exact}}).encode())
            def log_message(self, *_args): pass
        server = HTTPServer(("127.0.0.1", 0), Handler)
        thread = Thread(target=server.serve_forever, daemon=True); thread.start()
        try:
            rows = validate_with_engine(generate_cases(4, 4), f"http://127.0.0.1:{server.server_port}")
            self.assertTrue(all(row["engine_validated"] for row in rows))
            with self.assertRaises(ValueError):
                validate_with_engine([dict(rows[0], reference_answer="999")], f"http://127.0.0.1:{server.server_port}")
        finally:
            server.shutdown(); thread.join(); server.server_close()


if __name__ == "__main__":
    unittest.main()
