"""Validate and index an already recorded Twiggy Genie showcase."""
import argparse
import hashlib
import json
import re
import subprocess
import zipfile
from pathlib import Path

import imageio_ffmpeg

from showcase_features import SECTIONS

PARTS = [
    "Account, catalogue, chat and checkout",
    "Dietary rules, approval, delivery and MCP",
    "Hybrid retrieval, multilingual OCR, photo search and recommendations",
    "Memory, meal planning, reminders and groups",
    "Spending, audio, Bench and Control Room",
    "Restaurant operations, simulator and model experiments",
    "Reorder, Hinglish, activity history and mobile",
    "Restaurant hours and retry-safe cart writes",
]

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()


def mmss(seconds):
    minutes, seconds = divmod(round(seconds), 60)
    return f"{minutes}:{seconds:02d}"


def inspect(video):
    probe = subprocess.run([FFMPEG, "-hide_banner", "-i", str(video)], capture_output=True, text=True)
    parsed = re.search(r"Duration: (\d+):(\d+):(\d+\.\d+)", probe.stderr)
    if not parsed or "Video: h264" not in probe.stderr or "Audio: aac" not in probe.stderr:
        raise RuntimeError("Unrecognized MP4 streams in " + video.name)
    hours, minutes, seconds = map(float, parsed.groups())
    return hours * 3600 + minutes * 60 + seconds, probe.stderr.count("Chapter #")


def index(path):
    rows, headings, manifests = [], [], []
    total = 0
    for part, (label, scenes) in enumerate(zip(PARTS, SECTIONS, strict=True), 1):
        filename = f"Twiggy-Genie-Part-{part:02}.mp4"
        video = path / filename
        recorded = json.loads((path / f"Part-{part:02}-chapters.json").read_text())
        expected = [f"F{num:02}" for num, *_ in scenes]
        assert [chapter["id"] for chapter in recorded] == expected, video.name
        seconds, chapters = inspect(video)
        assert 0 < seconds < 180 and chapters == len(scenes), (video.name, seconds, chapters)
        subprocess.run([FFMPEG, "-v", "error", "-xerror", "-i", str(video), "-f", "null", "-"], check=True)
        if part == 5:
            volume = subprocess.run([FFMPEG, "-hide_banner", "-i", str(video), "-vn", "-af", "volumedetect", "-f", "null", "-"],
                                    capture_output=True, text=True, check=True)
            peak = re.search(r"max_volume:\s+(-?[\d.]+) dB", volume.stderr)
            assert peak and float(peak.group(1)) > -30, "Expected audible checkout preview"
        if len(recorded) < 2:
            span = recorded[0]["id"]
        else:
            span = recorded[0]["id"] + "–" + recorded[-1]["id"]
        rows.append(f"| [{part} · {label}]({filename}) | {span} | {mmss(seconds)} |")
        headings.extend([f"## Part {part} · {label}", ""])
        headings.extend(f"- **{mmss(row['start_seconds'])}** · **{row['id']}** {row['feature']}" for row in recorded)
        headings.append("")
        manifests.append({"file":filename,"seconds":seconds,"sha256":hashlib.sha256(video.read_bytes()).hexdigest(),"chapters":recorded})
        total += seconds

    overview = [
        "# Twiggy Genie feature audit showcase",
        "",
        f"Eight MP4 parts, 30 numbered chapters, {mmss(total)} total. Each part is shorter than three minutes "
        "and contains both on-screen titles and seekable chapter metadata.",
        "",
        "The videos show the local product using disposable accounts and simulated orders. "
        "F18 contains a spoken checkout preview. F11 shows a separately sourced photo. See the "
        "[photo attribution](https://github.com/Ashwath-Raj/Twiggy-Genie/blob/main/tests/fixtures/discovery/README.md) "
        "and the [full feature audit](https://github.com/Ashwath-Raj/Twiggy-Genie/blob/main/FEATURE_COVERAGE.md).",
        "",
        "| Part | Chapters | Duration |",
        "| --- | --- | ---: |",
    ]
    (path / "README.md").write_text("\n".join(overview + rows + [""] + headings).rstrip() + "\n")
    (path / "Video-manifest.json").write_text(json.dumps(manifests, indent=2) + "\n")
    print(f"Verified {len(manifests)} MP4 files and {sum(len(item['chapters']) for item in manifests)} chapters")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--zip", action="store_true")
    args = parser.parse_args()
    index(args.directory)
    if args.zip:
        export = args.directory / "Twiggy-Genie-audit-showcase.zip"
        with zipfile.ZipFile(export, "w", zipfile.ZIP_STORED) as archive:
            for item in sorted(args.directory.iterdir()):
                if item.suffix in {".mp4", ".json", ".md"} and not item.name.startswith("debug-"):
                    archive.write(item, item.name)
        with zipfile.ZipFile(export) as archive:
            assert archive.testzip() is None
