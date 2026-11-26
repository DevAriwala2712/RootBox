"""Build a deterministic graphics-heavy invoice corpus for a sustained worker burst."""
from pathlib import Path
import sys

from reportlab.pdfgen.canvas import Canvas


def create(target, count):
    target.mkdir(exist_ok=True)
    for i in range(1, count + 1):
        doc = Canvas(str(target / f"invoice-{i:03d}.pdf"), pageCompression=1, invariant=True)
        for page in range(25):
            doc.setFont("Helvetica", 10)
            doc.drawString(40, 780, f"Rootbox procurement invoice {i:03d}, page {page + 1}.")
            # Small compressed files with genuine PDF operator parsing work.
            for row in range(50):
                for col in range(24):
                    doc.rect(40 + 14 * col, 75 + 12 * row, 12, 9, stroke=1, fill=0)
            doc.showPage()
        doc.save()


if __name__ == "__main__":
    create(Path(sys.argv[1]), int(sys.argv[2]))
