"""Publisher conversion regression: PHY11023108 had searchable but invisible Chinese."""
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import qb_convert
import qb_quality


class PublisherChinese(unittest.TestCase):
    def test_lamp_gloss_prints_inside_the_brackets(self):
        root = qb_convert.find_qb_root(None)
        if not root or not shutil.which("soffice"):
            self.skipTest("requires the publisher originals and LibreOffice")
        source = root / "QB_102" / "1_ch02_LQ_e.docx"
        with tempfile.TemporaryDirectory() as work:
            path = Path(work)
            pdf = path / source.with_suffix(".pdf").name
            result = qb_convert.convert_one(source, pdf, root, path)
            self.assertTrue(result["ok"], result["log"])
            _, text, blank = qb_quality.pdf_text(pdf)
            self.assertIn("(走馬燈)", text)
            self.assertEqual(blank, [])
