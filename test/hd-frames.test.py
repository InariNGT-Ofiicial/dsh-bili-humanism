"""Offline local-frames regression using only the optional PyAV/Pillow wheels."""
from io import BytesIO
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

import av
from PIL import Image

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/media.py"
BOUNDS = ["--max-short-side", "480", "--max-long-side", "1920", "--max-pixels", "921600"]
HD = ["--downscale-hd", *BOUNDS]


def jpeg(size):
    buf = BytesIO()
    Image.new("RGB", size, (15, 83, 54)).save(buf, "JPEG")
    return buf.getvalue()


class Frames(unittest.TestCase):
    def check_run(self, path, flags, expected, interval=15):
        before = path.read_bytes()
        out = path.parent / "frames"
        args = [sys.executable, "-B", str(SCRIPT), "frames", str(path), str(out),
                "--duration", "2", "--strict-duration", "--interval", str(interval), *flags]
        done = subprocess.run(args, capture_output=True, timeout=30)
        self.assertEqual(path.read_bytes(), before)
        if expected is None:
            self.assertNotEqual(done.returncode, 0)
            self.assertIn(b"exceeds budget", done.stderr)
            self.assertFalse((out / "manifest.json").exists())
            self.assertFalse(list(out.glob("*.jpg")))
            if "--downscale-hd" in flags:
                self.assertEqual(list(path.parent.iterdir()), [path])
            return
        self.assertEqual(done.returncode, 0, done.stderr)
        frames = json.loads((out / "manifest.json").read_text(encoding="utf8"))["frames"]
        self.assertEqual([(f["width"], f["height"]) for f in frames], expected)
        for frame, size in zip(frames, expected):
            with Image.open(out / frame["file"]) as image:
                self.assertEqual(image.size, size)
                image.verify()

    def test_manual_default_automatic_limits_and_hd_output(self):
        for size, flags, expected in [
            ((1280, 720), [], [(1280, 720)]),
            ((1280, 720), BOUNDS, None),
            ((1280, 720), HD, [(853, 480)]),
            ((1080, 1920), HD, [(480, 853)]),
            ((1920, 1080), HD, [(853, 480)]),
            ((640, 360), HD, [(640, 360)]),
            ((3840, 2160), HD, None),
        ]:
            with self.subTest(size=size, flags=flags), TemporaryDirectory() as tmp:
                path = Path(tmp) / "input.mp4"
                with av.open(str(path), mode="w") as mux:
                    stream = mux.add_stream("mpeg4", rate=1)
                    stream.width, stream.height = size
                    stream.pix_fmt = "yuv420p"
                    sample = av.VideoFrame.from_image(Image.new("RGB", size))
                    for packet in stream.encode(sample) + stream.encode():
                        mux.mux(packet)
                self.check_run(path, flags, expected)

    def test_dimension_change_between_samples_rejects_entire_output(self):
        # Raw MJPEG can change dimensions without a new stream header.
        first = (640, 360)
        for oversized in [(1922, 720), (1082, 1082)]:
            with self.subTest(size=oversized), TemporaryDirectory() as tmp:
                path = Path(tmp) / "change.mjpeg"
                path.write_bytes(jpeg(first) + jpeg(oversized))
                with av.open(str(path)) as media:
                    stream = media.streams.video[0]
                    self.assertEqual((stream.width, stream.height), first)
                    frames = list(media.decode(video=0))
                    self.assertEqual([(f.width, f.height) for f in frames], [first, oversized])
                    self.assertLess(frames[1].time, 15)
                self.check_run(path, HD, None)

    def test_size_is_recomputed_for_each_sample(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "rotate.mjpeg"
            # The raw MJPEG demuxer reads 25 frames per second.
            path.write_bytes(jpeg((640, 360)) * 25 + jpeg((1080, 1920)))
            self.check_run(path, HD, [(640, 360), (480, 853)], interval=1)


if __name__ == "__main__":
    unittest.main()
