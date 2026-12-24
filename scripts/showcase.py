"""Record labelled Twiggy Genie chapters on an isolated loopback instance."""
import argparse
import json
import os
import re
import secrets
import sqlite3
import subprocess
import tempfile
import time
import wave
from pathlib import Path
from urllib.error import URLError
from urllib.request import Request, urlopen

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import expect, sync_playwright
import imageio_ffmpeg

from showcase_features import SECTIONS

ROOT = Path(__file__).resolve().parents[1]
SIZE = (1280, 832)
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()


def request(base, path, token="", body=None, method=None):
    payload = None if body is None else json.dumps(body).encode()
    req = Request(base + "/api/" + path, payload, method=method,
                  headers={"Content-Type": "application/json", "Authorization": "Bearer " + token})
    with urlopen(req, timeout=60) as response:
        return json.load(response)


class Demo:
    def __init__(self, browser, base, database, destination, number, title, *, operator=False, blank=False):
        self.browser = browser
        self.base = base
        self.database = database
        self.destination = destination
        self.number = number
        self.title = title
        self.errors = []
        self.audio=None
        self.audio_at=None
        self.started=time.monotonic()
        self.context = browser.new_context(viewport={"width": SIZE[0], "height": SIZE[1]},
                                           record_video_dir=destination, record_video_size={"width": SIZE[0], "height": SIZE[1]})
        self.page = self.context.new_page()
        self.page.set_default_timeout(10500)
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.token = None if blank else self.account(operator=operator)
        if self.token:
            self.context.add_init_script("sessionStorage.setItem('twiggy', " + json.dumps(self.token) +
                                         "); sessionStorage.setItem('member','yes')")
        self.page.goto(base, wait_until="domcontentloaded", timeout=30000)
        expect(self.page.locator(".dish").first).to_be_visible(timeout=20000)
        self.step(title)

    def account(self, operator=False, name="Demo diner"):
        email = "demo-" + secrets.token_hex(7) + "@example.invalid"
        profile = {"name": name, "city": "Bengaluru", "allergens": [], "diet": "veg", "budget": 8000}
        token = request(self.base, "register", body={"email": email, "password": secrets.token_urlsafe(24), "profile": profile})["token"]
        if operator:
            with sqlite3.connect(self.database) as db:
                uid, = db.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone()
                db.execute("INSERT INTO platform_operators VALUES (?)", (uid,))
        return token

    def api(self, path, body=None, method=None):
        return request(self.base, path, self.token or "", body, method)

    def seed_order(self, dish_id=None):
        if not dish_id:
            dish_id = self.api("restaurants/search", {"limit": 1})["dishes"][0]["id"]
        self.api("cart/items", {"dish_id": dish_id, "quantity": 1})
        preview = self.api("orders/preview", {})
        return self.api("orders", {"confirmation_id": preview["confirmation_id"]})

    def button(self, label):
        return self.page.get_by_role("button", name=label, exact=True)

    def tool(self, label):
        self.button("Workspace tools").click()
        self.button(label).click()

    def hold(self, ms=1000):
        self.page.wait_for_timeout(ms)

    def step(self, label, detail=""):
        self.page.evaluate("""([caption,detail,code])=>{
            let card=document.getElementById('recording-caption')
            if(!card){
              card=document.createElement('div');card.id='recording-caption';card.setAttribute('aria-hidden','true')
              card.style.cssText='position:fixed;left:20px;bottom:18px;padding:10px 17px;width:max-content;max-width:min(520px,75vw);z-index:2147483647;background:#172820;color:#fff;border-left:4px solid #f5a963;border-radius:9px;box-shadow:0 4px 22px #0003;pointer-events:none;font:600 16px/1.42 system-ui'
              document.body.appendChild(card)
            }
            (document.querySelector('dialog[open]') || document.body).appendChild(card)
            const label=document.createElement('small');label.textContent=code+' · TWIGGY GENIE';label.style.cssText='display:block;color:#f6ba84;font:700 10px/1.5 system-ui;letter-spacing:1.3px'
            const line=document.createElement('div');line.textContent=caption
            const note=document.createElement('small');note.textContent=detail;note.style.cssText='color:#e2e9dd;font-size:13px'
            card.replaceChildren(label,line,note)
        }""", [label, detail, f"F{self.number:02}"])
        self.hold(630)


def ffmpeg(*args):
    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", *map(str, args)],
                   check=True, stdout=subprocess.DEVNULL)


def media_length(path):
    result = subprocess.run([FFMPEG, "-hide_banner", "-i", str(path)], capture_output=True, text=True)
    match = re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", result.stderr)
    if not match:
        raise RuntimeError("Unrecognized video " + str(path))
    h, m, s = map(float, match.groups())
    return 3600*h + 60*m + s


def title_card(path, part, num, label, description):
    title = Image.new("RGB", SIZE, "#192b22")
    draw = ImageDraw.Draw(title)
    bold = "/usr/share/fonts/truetype/lato/Lato-Bold.ttf"
    regular = "/usr/share/fonts/truetype/lato/Lato-Regular.ttf"
    font = lambda name, px: ImageFont.truetype(name, px)
    draw.rectangle((74, 80, 112, 86), fill="#f6ad73")
    draw.text((74, 111), f"TWIGGY GENIE  /  PRODUCT SHOWCASE  /  PART {part:02}", font=font(bold, 19), fill="#f6ad73")
    draw.text((69, 246), f"F{num:02}", font=font(bold, 163), fill="#d9b59c")
    draw.text((79, 438), label, font=font(bold, 48), fill="#fff9f2")
    draw.text((80, 520), description, font=font(regular, 26), fill="#e0e6d8")
    draw.line((80, 689, 1200, 689), fill="#708579", width=1)
    draw.text((80, 720), "Local product walkthrough  ·  Simulated orders and delivery", font=font(regular, 19), fill="#e0e6d8")
    title.save(path)


def encode(chapter, title, output, duration, audio=None, audio_at=None):
    speed = max(1, duration / 36)
    length = 2.55 + duration/speed
    source = ["-i",audio] if audio else ["-f","lavfi","-i","anullsrc=r=44100:cl=mono"]
    delay = int(1000*(2.55+(audio_at or 0)/speed))
    ffmpeg("-loop", "1", "-framerate", "24", "-t", "2.55", "-i", title, "-i", chapter,
           *source,"-filter_complex_threads", "2",
           "-filter_complex",
           f"[0:v]fps=24,setsar=1[a];[1:v]setpts=PTS/{speed:.6f},fps=24,setsar=1[b];[a][b]concat=n=2:v=1:a=0[v];[2:a]aresample=44100,adelay={delay},apad[aud]",
           "-map", "[v]", "-map","[aud]","-t",f"{length:.3f}", "-c:v", "libx264", "-threads", "3", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p",
           "-c:a","aac","-b:a","96k","-ac","1","-movflags", "+faststart", output)


def run_parts(browser, base, database, output, work, parts, silent=False):
    logs = []
    for part, scenes in enumerate(SECTIONS, 1):
        if part not in parts:
            continue
        manifest = []
        timestamp = 0
        for num, label, description, scene, flags in scenes:
            chapter = work / f"feature-{num:02}.mp4"
            print(f"Recording F{num:02} {label}", flush=True)
            demo = Demo(browser, base, database, work, num, label, **flags)
            try:
                scene(demo)
                demo.hold(1250)
                if demo.errors:
                    raise RuntimeError("Browser errors: " + ", ".join(demo.errors))
            except Exception:
                demo.page.screenshot(path=output / f"debug-feature-{num:02}.png")
                raise
            finally:
                video = demo.page.video
                demo.context.close()
            raw = video.path()
            title = work / f"feature-{num:02}.png"
            title_card(title, part, num, label, description)
            audio=None
            if demo.audio and not silent:
                audio=work / f"feature-{num:02}.wav"
                audio.write_bytes(demo.audio)
            encode(raw, title, chapter, media_length(raw),audio,demo.audio_at)
            length = media_length(chapter)
            manifest.append(chapter)
            logs.append({"part": part, "id": f"F{num:02}", "feature": label, "start_seconds": round(timestamp, 2), "duration_seconds": round(length, 2)})
            timestamp += length
        listing = work / f"part-{part:02}.txt"
        listing.write_text("".join(f"file '{f.name}'\n" for f in manifest))
        result = output / f"Twiggy-Genie-Part-{part:02}.mp4"
        concatenated = work / f"combined-{part:02}.mp4"
        ffmpeg("-f", "concat", "-safe", "0", "-i", listing, "-c", "copy", concatenated)
        rows = [row for row in logs if row["part"] == part]
        metadata = work / "chapter-metadata.txt"
        marks = [";FFMETADATA1", f"title=Twiggy Genie · Product Showcase · Part {part:02}"]
        for row in rows:
            start = round(row["start_seconds"] * 1000)
            end = start + round(row["duration_seconds"] * 1000)
            title = (row["id"] + " · " + row["feature"]).replace("=", "\\=").replace(";", "\\;").replace("#", "\\#")
            marks.extend(["[CHAPTER]", "TIMEBASE=1/1000", f"START={start}", f"END={end}", f"title={title}"])
        metadata.write_text("\n".join(marks) + "\n")
        ffmpeg("-i", concatenated, "-f", "ffmetadata", "-i", metadata, "-map", "0:v", "-map", "0:a",
               "-map_metadata", "1", "-map_chapters", "1", "-c", "copy", "-movflags", "+faststart", result)
        total = media_length(result)
        assert total < 180, (result.name, total)
        print(f"Saved {result.name} ({total:.1f} s)", flush=True)
        (output / f"Part-{part:02}-chapters.json").write_text(json.dumps([row for row in logs if row["part"] == part], indent=2) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--parts", nargs="+", type=int)
    parser.add_argument("--silent", action="store_true")
    parser.add_argument("--port", type=int, default=3223)
    args = parser.parse_args()
    os.chdir(ROOT)
    args.out = args.out.resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    parts = set(args.parts or range(1, len(SECTIONS) + 1))
    base = "http://127.0.0.1:" + str(args.port)
    with tempfile.TemporaryDirectory(prefix="twiggy-video-") as temporary:
        work = Path(temporary)
        database = work / "demo.sqlite"
        env = {**os.environ, "DB_PATH": str(database), "QUIET": "1", "STEP_MS": "6500",
               "PORT": str(args.port), "HOST": "127.0.0.1", "OPENAI_API_KEY": "",
               "GENIE_SECONDARY_API_KEY": ""}
        with (work/"server.log").open("w") as log:
            server = subprocess.Popen(["node", "server/main.ts"], env=env, stdout=log, stderr=log)
            try:
                for _ in range(120):
                    if server.poll() is not None:
                        raise RuntimeError((work/"server.log").read_text())
                    try:
                        urlopen(base + "/health", timeout=1).close()
                        if database.exists():
                            break
                    except URLError:
                        time.sleep(.25)
                else:
                    raise RuntimeError("The isolated demo did not start")
                voice_token=request(base,"eval/token",body={"city":"Bengaluru","diet":"veg","allergens":[],"budget":500})["token"] if parts.intersection({5, 7}) else None
                def input_file(text, language, name):
                    mouth=Request(base+"/api/voice/speak",data=json.dumps({"text":text,"lang":language}).encode(),headers={"Content-Type":"application/json","Authorization":"Bearer "+voice_token})
                    speech=work/name
                    speech.write_bytes(urlopen(mouth,timeout=30).read())
                    with wave.open(str(speech),"rb") as f:
                        params=f.getparams();payload=f.readframes(f.getnframes())
                    with wave.open(str(speech),"wb") as f:
                        f.setparams(params);f.writeframes(bytes(params.framerate*params.sampwidth//3)+payload+bytes(params.framerate*params.sampwidth*2))
                    return speech
                args_chromium = []
                if 5 in parts:
                    english = input_file("Please show me a chocolate brownie.", "en-IN", "english.wav")
                    args_chromium = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
                                     "--use-file-for-fake-audio-capture=" + str(english),
                                     "--autoplay-policy=no-user-gesture-required"]
                if 7 in parts:
                    input_file("मुझे मसाला डोसा दिखाओ", "hi-IN", "hindi.wav")
                with sync_playwright() as pw:
                    browser = pw.chromium.launch(slow_mo=135, args=args_chromium)
                    run_parts(browser, base, database, args.out, work, parts, args.silent)
                    browser.close()
            finally:
                server.terminate()
                try:
                    server.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()


if __name__ == "__main__":
    main()
