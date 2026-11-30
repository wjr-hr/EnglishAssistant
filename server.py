"""ReadScope: single-user local reading assistant, Python 3.10+, no dependencies."""
import argparse
import json
import re
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent
MAX_BODY = 1_000_000


def today():
    return datetime.now().astimezone().date().isoformat()


def now():
    return datetime.now().astimezone().isoformat(timespec="seconds")


def words_in(text):
    return re.findall(r"[A-Za-z]+(?:['’-][A-Za-z]+)*", text)


def estimate_level(text):
    """Transparent heuristic, not a certified CEFR assessment."""
    words = words_in(text)
    sentences = max(1, len(re.findall(r"[.!?]+(?:\s|$)", text)))
    score = len(words) / sentences + 35 * sum(len(w) >= 8 for w in words) / max(1, len(words))
    return "B1" if score < 20 else "B2" if score < 30 else "C1"


class ValidationError(Exception):
    pass


def string(data, key, maximum, default=None):
    value = data.get(key, default)
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > maximum:
        raise ValidationError(f"{key} 必须为 1–{maximum} 个字符")
    return value.strip()


def integer(data, key, lo, hi):
    value = data.get(key)
    if type(value) is not int or not lo <= value <= hi:
        raise ValidationError(f"{key} 必须为 {lo}–{hi} 的整数")
    return value


class Store:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.lexicon = json.loads((ROOT / "content/lexicon.json").read_text(encoding="utf-8"))
        with self.db() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS articles (
                    id INTEGER PRIMARY KEY, title TEXT NOT NULL, subtitle TEXT NOT NULL DEFAULT '',
                    category TEXT NOT NULL, level TEXT NOT NULL, source TEXT NOT NULL,
                    body TEXT NOT NULL, word_count INTEGER NOT NULL, progress INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL, last_read TEXT, completed_at TEXT
                );
                CREATE TABLE IF NOT EXISTS vocabulary (
                    id INTEGER PRIMARY KEY, word TEXT UNIQUE NOT NULL COLLATE NOCASE,
                    meaning TEXT NOT NULL, phonetic TEXT NOT NULL DEFAULT '', context TEXT NOT NULL DEFAULT '',
                    article_title TEXT NOT NULL DEFAULT '', mastery TEXT NOT NULL DEFAULT 'new',
                    interval_days INTEGER NOT NULL DEFAULT 0, repetitions INTEGER NOT NULL DEFAULT 0,
                    due_date TEXT NOT NULL, created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS activity (
                    day TEXT PRIMARY KEY, checked INTEGER NOT NULL DEFAULT 0,
                    seconds INTEGER NOT NULL DEFAULT 0, reviews INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS review_log (
                    id INTEGER PRIMARY KEY, word_id INTEGER, word TEXT NOT NULL,
                    rating TEXT NOT NULL, reviewed_at TEXT NOT NULL, next_due TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            """)
            if not db.execute("SELECT 1 FROM metadata WHERE key='seeded'").fetchone():
                for article in json.loads((ROOT / "content/articles.json").read_text(encoding="utf-8")):
                    self.insert_article(db, article)
                db.execute("INSERT INTO metadata VALUES ('seeded', '1')")

    @contextmanager
    def db(self):
        with self.lock:
            db = sqlite3.connect(self.path, timeout=10)
            db.row_factory = sqlite3.Row
            try:
                yield db
                db.commit()
            except Exception:
                db.rollback()
                raise
            finally:
                db.close()

    def insert_article(self, db, data):
        title = string(data, "title", 180)
        body = string(data, "body", 100_000)
        if len(words_in(body)) < 20:
            raise ValidationError("文章至少需要 20 个英文单词")
        level = data.get("level", "auto")
        if level not in ("auto", "B1", "B2", "C1"):
            raise ValidationError("难度请选择 B1、B2、C1 或自动")
        category = string(data, "category", 30, "我的导入")
        source = string(data, "source", 300, "用户导入 · 请确认阅读授权")
        subtitle = data.get("subtitle", "个人阅读材料")
        if not isinstance(subtitle, str) or len(subtitle) > 200:
            raise ValidationError("副标题过长")
        cursor = db.execute("""INSERT INTO articles
            (title,subtitle,category,level,source,body,word_count,created_at)
            VALUES (?,?,?,?,?,?,?,?)""", (title, subtitle, category,
            estimate_level(body) if level == "auto" else level, source, body,
            len(words_in(body)), now()))
        return cursor.lastrowid

    def lookup(self, raw):
        word = raw.strip().lower().replace("’", "'")
        if not re.fullmatch(r"[a-z][a-z' -]{0,59}", word):
            raise ValidationError("请选择 1–60 个字符的英文单词或短语")
        candidates = [word]
        if word.endswith("ies"):
            candidates.append(word[:-3] + "y")
        if word.endswith("s"):
            candidates.extend([word[:-1], word[:-2]])
        if word.endswith("ing"):
            candidates.extend([word[:-3], word[:-3] + "e", word[:-4]])
        if word.endswith("ed"):
            candidates.extend([word[:-2], word[:-1], word[:-3]])
        for candidate in candidates:
            if candidate in self.lexicon:
                return {"word": word, "lemma": candidate, "found": True,
                        "source": "ReadScope 内置教学词表（AI 辅助编写，非权威词典）", **self.lexicon[candidate]}
        return {"word": word, "found": False, "meaning": "", "phonetic": "",
                "source": "内置词表未收录；可填写查证后的释义并加入生词本"}

    def stats(self, db):
        activity = [dict(r) for r in db.execute("SELECT * FROM activity ORDER BY day")]
        checked = {r["day"] for r in activity if r["checked"]}
        cursor = datetime.fromisoformat(today()).date()
        if cursor.isoformat() not in checked:
            cursor -= timedelta(days=1)
        streak = 0
        while cursor.isoformat() in checked:
            streak += 1
            cursor -= timedelta(days=1)
        return {"today": today(), "streak": streak, "checkin_days": len(checked),
                "checked_today": today() in checked, "activity": activity,
                "reading_seconds": sum(r["seconds"] for r in activity),
                "reviews": sum(r["reviews"] for r in activity),
                "articles": db.execute("SELECT COUNT(*) FROM articles").fetchone()[0],
                "completed": db.execute("SELECT COUNT(*) FROM articles WHERE progress=100").fetchone()[0],
                "words": db.execute("SELECT COUNT(*) FROM vocabulary").fetchone()[0],
                "mastered": db.execute("SELECT COUNT(*) FROM vocabulary WHERE mastery='mastered'").fetchone()[0],
                "due": db.execute("SELECT COUNT(*) FROM vocabulary WHERE due_date<=?", (today(),)).fetchone()[0]}

    def handle(self, method, path, query, data):
        with self.db() as db:
            if method == "GET" and path == "/api/articles":
                return [dict(r) for r in db.execute("SELECT * FROM articles ORDER BY created_at DESC,id ASC")]
            if method == "POST" and path == "/api/articles":
                aid = self.insert_article(db, data)
                return dict(db.execute("SELECT * FROM articles WHERE id=?", (aid,)).fetchone())
            match = re.fullmatch(r"/api/articles/(\d+)(/progress)?", path)
            if match:
                aid = int(match[1])
                if not db.execute("SELECT 1 FROM articles WHERE id=?", (aid,)).fetchone():
                    return None
                if method == "DELETE" and not match[2]:
                    db.execute("DELETE FROM articles WHERE id=?", (aid,))
                    return {"ok": True}
                if method == "POST" and match[2]:
                    progress = integer(data, "progress", 0, 100)
                    seconds = integer(data, "seconds", 0, 120)
                    db.execute("""UPDATE articles SET progress=MAX(progress,?), last_read=?,
                        completed_at=CASE WHEN ?=100 THEN COALESCE(completed_at,?) ELSE completed_at END
                        WHERE id=?""", (progress, now(), progress, now(), aid))
                    db.execute("""INSERT INTO activity(day,seconds) VALUES (?,?)
                        ON CONFLICT(day) DO UPDATE SET seconds=seconds+excluded.seconds""", (today(), seconds))
                    return {"ok": True}
            if method == "GET" and path == "/api/lookup":
                return self.lookup(query.get("word", [""])[0])
            if method == "GET" and path == "/api/words":
                return [dict(r) for r in db.execute("SELECT * FROM vocabulary ORDER BY created_at DESC,id DESC")]
            if method == "POST" and path == "/api/words":
                word = string(data, "word", 60).lower()
                self.lookup(word)
                meaning = string(data, "meaning", 1000)
                context = data.get("context", "")
                title = data.get("article_title", "")
                phonetic = data.get("phonetic", "")
                if any(not isinstance(x, str) or len(x) > cap for x, cap in
                       [(context, 2000), (title, 180), (phonetic, 100)]):
                    raise ValidationError("语境、来源或音标格式不正确")
                db.execute("""INSERT INTO vocabulary(word,meaning,phonetic,context,article_title,due_date,created_at)
                    VALUES (?,?,?,?,?,?,?) ON CONFLICT(word) DO UPDATE SET meaning=excluded.meaning,
                    phonetic=excluded.phonetic,context=excluded.context,article_title=excluded.article_title""",
                    (word, meaning, phonetic, context, title, today(), now()))
                return dict(db.execute("SELECT * FROM vocabulary WHERE word=?", (word,)).fetchone())
            match = re.fullmatch(r"/api/words/(\d+)(/review)?", path)
            if match:
                wid = int(match[1])
                row = db.execute("SELECT * FROM vocabulary WHERE id=?", (wid,)).fetchone()
                if not row:
                    return None
                if method == "DELETE" and not match[2]:
                    db.execute("DELETE FROM vocabulary WHERE id=?", (wid,))
                    return {"ok": True}
                if method == "PATCH" and not match[2]:
                    mastery = data.get("mastery")
                    if mastery not in ("new", "learning", "mastered"):
                        raise ValidationError("掌握度无效")
                    gap = {"new": 0, "learning": 1, "mastered": 30}[mastery]
                    due = (datetime.fromisoformat(today()) + timedelta(days=gap)).date().isoformat()
                    db.execute("UPDATE vocabulary SET mastery=?,interval_days=?,due_date=? WHERE id=?",
                               (mastery, gap, due, wid))
                    return {"ok": True}
                if method == "POST" and match[2]:
                    rating = data.get("rating")
                    if rating not in ("again", "good", "easy"):
                        raise ValidationError("复习评分无效")
                    if row["due_date"] > today():
                        raise ValidationError("该词尚未到复习日期，请勿重复评分")
                    gap = 1 if rating == "again" else max(2, row["interval_days"] * 2) if rating == "good" else max(4, row["interval_days"] * 3)
                    gap = min(180, gap)
                    mastery = "learning" if rating == "again" or gap < 21 else "mastered"
                    due = (datetime.fromisoformat(today()) + timedelta(days=gap)).date().isoformat()
                    db.execute("""UPDATE vocabulary SET mastery=?,interval_days=?,due_date=?,
                        repetitions=repetitions+1 WHERE id=?""", (mastery, gap, due, wid))
                    db.execute("INSERT INTO review_log(word_id,word,rating,reviewed_at,next_due) VALUES (?,?,?,?,?)",
                               (wid, row["word"], rating, now(), due))
                    db.execute("""INSERT INTO activity(day,reviews) VALUES (?,1)
                        ON CONFLICT(day) DO UPDATE SET reviews=reviews+1""", (today(),))
                    return {"ok": True, "due_date": due, "interval_days": gap}
            if method == "GET" and path == "/api/stats":
                return self.stats(db)
            if method == "POST" and path == "/api/checkin":
                row = db.execute("SELECT seconds,reviews FROM activity WHERE day=?", (today(),)).fetchone()
                if not row or (row[0] < 30 and row[1] == 0):
                    raise ValidationError("先专注阅读 30 秒或完成一次生词复习，再来打卡")
                db.execute("UPDATE activity SET checked=1 WHERE day=?", (today(),))
                return self.stats(db)
            if method == "GET" and path == "/api/export":
                return {"version": 1, "exported_at": now(), "articles": [dict(r) for r in db.execute("SELECT * FROM articles")],
                        "vocabulary": [dict(r) for r in db.execute("SELECT * FROM vocabulary")],
                        "activity": [dict(r) for r in db.execute("SELECT * FROM activity")],
                        "review_log": [dict(r) for r in db.execute("SELECT * FROM review_log")]}
        return None


class Handler(BaseHTTPRequestHandler):
    server_version = "ReadScope/1.0"

    def respond(self, status, payload, content_type="application/json; charset=utf-8"):
        body = json.dumps(payload, ensure_ascii=False).encode() if content_type.startswith("application/json") else payload
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        self.end_headers()
        self.wfile.write(body)

    def handle_request(self):
        # Bind only to loopback. Reject browser cross-site writes and DNS rebinding.
        allowed = {f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}"}
        host = self.headers.get("Host", "")
        if host not in allowed:
            return self.respond(403, {"error": "仅允许本机访问"})
        if self.command != "GET":
            origin = self.headers.get("Origin")
            if (origin and origin not in {"http://" + h for h in allowed}) or self.headers.get("Sec-Fetch-Site") == "cross-site":
                return self.respond(403, {"error": "禁止跨站修改"})
        parsed = urlparse(self.path)
        try:
            data = {}
            if self.command in ("POST", "PATCH"):
                if self.headers.get("Content-Type", "").split(";")[0] != "application/json":
                    return self.respond(415, {"error": "请使用 application/json"})
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= MAX_BODY:
                    return self.respond(413, {"error": "请求为空或超过 1 MB"})
                data = json.loads(self.rfile.read(length))
                if not isinstance(data, dict):
                    raise ValidationError("请求必须为 JSON 对象")
            if parsed.path.startswith("/api/"):
                result = self.server.store.handle(self.command, parsed.path, parse_qs(parsed.query), data)
                return self.respond(404, {"error": "记录或接口不存在"}) if result is None else self.respond(200, result)
            if self.command == "GET":
                files = {"/": ("index.html", "text/html"), "/index.html": ("index.html", "text/html"),
                         "/app.js": ("app.js", "text/javascript"), "/style.css": ("style.css", "text/css"),
                         "/favicon.svg": ("favicon.svg", "image/svg+xml")}
                if parsed.path in files:
                    name, mime = files[parsed.path]
                    return self.respond(200, (ROOT / "web" / name).read_bytes(), mime + "; charset=utf-8")
            self.respond(404, {"error": "页面不存在"})
        except (ValidationError, ValueError, UnicodeError) as exc:
            self.respond(400, {"error": str(exc) if isinstance(exc, ValidationError) else "请求格式错误"})
        except Exception:
            import traceback
            traceback.print_exc()
            self.respond(500, {"error": "服务内部错误，请查看终端日志"})

    do_GET = do_POST = do_PATCH = do_DELETE = handle_request


def make_server(db_path, port=8765):
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.store = Store(db_path)
    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="ReadScope local server")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--db", default=str(ROOT / "data/readscope.db"))
    args = parser.parse_args()
    server = make_server(args.db, args.port)
    print(f"ReadScope is ready: http://127.0.0.1:{server.server_port}", flush=True)
    print("Single-user local app. Press Ctrl+C to stop.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
