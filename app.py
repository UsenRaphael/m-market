# ============================================================
# M Market backend (Flask + SQLite)
# Run it with:  python app.py   then open http://127.0.0.1:5000
# ============================================================
import os
import sqlite3
import uuid
from datetime import datetime, timezone
from functools import wraps

from flask import Flask, request, jsonify, session, send_from_directory, abort, g
from werkzeug.security import generate_password_hash, check_password_hash

# BASE is the folder this file lives in (where your .html files are)
BASE = os.path.dirname(os.path.abspath(__file__))
DB_FILE = os.path.join(BASE, "mmarket.db")
PHOTO_FOLDER = os.path.join(BASE, "provider_photos")
os.makedirs(PHOTO_FOLDER, exist_ok=True)

app = Flask(__name__)
# The secret key signs the login cookie. Before going live, set a real one:
#   SECRET_KEY=some-long-random-text
app.secret_key = os.environ.get("SECRET_KEY", "dev-only-change-me")
app.config["MAX_CONTENT_LENGTH"] = 20 * 1024 * 1024  # max upload size: 20 MB

PHOTO_TYPES = {".jpg", ".jpeg", ".png", ".gif", ".webp"}
# Only these kinds of files can be downloaded by visitors.
# (This keeps app.py and the database private.)
PUBLIC_TYPES = PHOTO_TYPES | {".html", ".css", ".js", ".svg", ".ico"}


# ------------------------------------------------------------
# DATABASE HELPERS
# ------------------------------------------------------------
def get_db():
    """Open the database once per request and reuse it."""
    if "db" not in g:
        g.db = sqlite3.connect(DB_FILE)
        g.db.row_factory = sqlite3.Row   # lets us read columns by name
    return g.db


@app.teardown_appcontext
def close_db(error):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db():
    """Create the tables the first time the app runs."""
    db = sqlite3.connect(DB_FILE)
    db.executescript("""
        CREATE TABLE IF NOT EXISTS users (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            name          TEXT NOT NULL,
            email         TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            created_at    TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS professionals (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id     INTEGER NOT NULL UNIQUE,
            name        TEXT NOT NULL,
            category    TEXT NOT NULL,
            experience  TEXT NOT NULL,
            area        TEXT NOT NULL,
            phone       TEXT NOT NULL,
            whatsapp    TEXT,
            email       TEXT,
            about       TEXT NOT NULL,
            photos      TEXT NOT NULL DEFAULT '',
            created_at  TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS conversations (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            pro_id      INTEGER NOT NULL,
            customer_id INTEGER NOT NULL,
            created_at  TEXT NOT NULL,
            UNIQUE (pro_id, customer_id)
        );
        CREATE TABLE IF NOT EXISTS messages (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            conversation_id INTEGER NOT NULL,
            sender_id       INTEGER NOT NULL,
            body            TEXT NOT NULL,
            created_at      TEXT NOT NULL
        );
    """)
    db.commit()
    db.close()


def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def error(message, status=400):
    return jsonify({"error": message}), status


# ------------------------------------------------------------
# LOGIN HELPERS
# ------------------------------------------------------------
def current_user():
    """Return the logged-in user row, or None."""
    user_id = session.get("user_id")
    if not user_id:
        return None
    return get_db().execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()


def login_required(view):
    """Put @login_required above a route to block people who aren't logged in."""
    @wraps(view)
    def wrapper(*args, **kwargs):
        if current_user() is None:
            return error("Please log in first.", 401)
        return view(*args, **kwargs)
    return wrapper


def user_json(user):
    pro = get_db().execute("SELECT id FROM professionals WHERE user_id = ?", (user["id"],)).fetchone()
    return {"id": user["id"], "name": user["name"], "email": user["email"],
            "is_professional": pro is not None}


# ------------------------------------------------------------
# ACCOUNTS: sign up, log in, log out, who am I
# ------------------------------------------------------------
@app.post("/api/signup")
def signup():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""

    if len(name) < 2:
        return error("Please enter your name.")
    if "@" not in email or "." not in email:
        return error("Please enter a valid email.")
    if len(password) < 6:
        return error("Password must be at least 6 characters.")

    db = get_db()
    if db.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone():
        return error("An account with this email already exists. Try logging in.", 409)

    # We never store the real password, only a scrambled version of it.
    cursor = db.execute(
        "INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
        (name, email, generate_password_hash(password), now()))
    db.commit()

    session["user_id"] = cursor.lastrowid   # this logs them in
    return jsonify(user_json(current_user())), 201


@app.post("/api/login")
def login():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""

    user = get_db().execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    if user is None or not check_password_hash(user["password_hash"], password):
        return error("Wrong email or password.", 401)

    session["user_id"] = user["id"]
    return jsonify(user_json(user))


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify({"ok": True})


@app.get("/api/me")
def me():
    user = current_user()
    return jsonify(user_json(user) if user else None)


# ------------------------------------------------------------
# PROFESSIONALS: register and list
# ------------------------------------------------------------
def pro_json(row):
    """Public info only. Phone and email stay private; people reach out through chat."""
    photos = [p for p in row["photos"].split(",") if p]
    return {"id": row["id"], "name": row["name"], "category": row["category"],
            "experience": row["experience"], "area": row["area"],
            "about": row["about"],
            "photos": ["provider_photos/" + p for p in photos]}


@app.post("/api/professionals")
@login_required
def register_professional():
    user = current_user()
    db = get_db()

    if db.execute("SELECT id FROM professionals WHERE user_id = ?", (user["id"],)).fetchone():
        return error("You have already registered as a professional.", 409)

    form = request.form
    name = form.get("name", "").strip()
    category = form.get("category", "").strip()
    experience = form.get("experience", "").strip()
    area = form.get("area", "").strip()
    phone = form.get("phone", "").strip()
    whatsapp = form.get("whatsapp", "").strip()
    email = form.get("email", "").strip()
    about = form.get("about", "").strip()

    if not (name and category and experience and area and phone and about):
        return error("Please fill in all the required fields.")
    if len(about) > 300:
        return error("The description is too long (300 characters max).")

    # Save up to 5 photos. We give each file a random name so nothing clashes.
    saved = []
    for photo in request.files.getlist("photos")[:5]:
        ext = os.path.splitext(photo.filename or "")[1].lower()
        if ext not in PHOTO_TYPES:
            continue
        filename = uuid.uuid4().hex + ext
        photo.save(os.path.join(PHOTO_FOLDER, filename))
        saved.append(filename)

    cursor = db.execute(
        """INSERT INTO professionals
           (user_id, name, category, experience, area, phone, whatsapp, email, about, photos, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (user["id"], name, category, experience, area, phone, whatsapp, email,
         about, ",".join(saved), now()))
    db.commit()
    return jsonify({"id": cursor.lastrowid, "name": name}), 201


@app.get("/api/professionals")
def list_professionals():
    category = request.args.get("category", "").strip()
    q = request.args.get("q", "").strip()
    limit = request.args.get("limit", type=int) or 200

    sql = "SELECT * FROM professionals WHERE 1=1"
    params = []
    if category and category != "All":
        sql += " AND category = ?"
        params.append(category)
    if q:
        sql += " AND (name LIKE ? OR category LIKE ? OR area LIKE ? OR about LIKE ?)"
        params += ["%" + q + "%"] * 4
    sql += " ORDER BY id DESC LIMIT ?"
    params.append(limit)

    rows = get_db().execute(sql, params).fetchall()
    return jsonify([pro_json(r) for r in rows])


# ------------------------------------------------------------
# MESSAGES: conversations between a customer and a professional
# ------------------------------------------------------------
def my_conversation(conversation_id):
    """Find a conversation, but only if the logged-in user is part of it."""
    user = current_user()
    row = get_db().execute(
        """SELECT c.*, p.user_id AS pro_user_id FROM conversations c
           JOIN professionals p ON p.id = c.pro_id WHERE c.id = ?""",
        (conversation_id,)).fetchone()
    if row is None or user["id"] not in (row["customer_id"], row["pro_user_id"]):
        abort(404)
    return row


@app.post("/api/conversations")
@login_required
def start_conversation():
    """Open a chat with a professional (or reuse the one that already exists)."""
    user = current_user()
    db = get_db()
    pro_id = (request.get_json(silent=True) or {}).get("pro_id")

    pro = db.execute("SELECT * FROM professionals WHERE id = ?", (pro_id,)).fetchone()
    if pro is None:
        return error("That professional was not found.", 404)
    if pro["user_id"] == user["id"]:
        return error("This is your own profile, so you can't message yourself.")

    row = db.execute("SELECT id FROM conversations WHERE pro_id = ? AND customer_id = ?",
                     (pro["id"], user["id"])).fetchone()
    if row is None:
        cursor = db.execute(
            "INSERT INTO conversations (pro_id, customer_id, created_at) VALUES (?, ?, ?)",
            (pro["id"], user["id"], now()))
        db.commit()
        return jsonify({"id": cursor.lastrowid})
    return jsonify({"id": row["id"]})


@app.get("/api/conversations")
@login_required
def list_conversations():
    user = current_user()
    rows = get_db().execute(
        """SELECT c.id, c.created_at, c.customer_id,
                  p.name AS pro_name, p.category,
                  u.name AS customer_name,
                  (SELECT body FROM messages WHERE conversation_id = c.id
                   ORDER BY id DESC LIMIT 1) AS last_body,
                  (SELECT created_at FROM messages WHERE conversation_id = c.id
                   ORDER BY id DESC LIMIT 1) AS last_time
           FROM conversations c
           JOIN professionals p ON p.id = c.pro_id
           JOIN users u ON u.id = c.customer_id
           WHERE c.customer_id = ? OR p.user_id = ?
           ORDER BY COALESCE(last_time, c.created_at) DESC""",
        (user["id"], user["id"])).fetchall()

    result = []
    for r in rows:
        i_am_customer = r["customer_id"] == user["id"]
        result.append({
            "id": r["id"],
            # Customers see the professional's name; professionals see the customer's name
            "name": r["pro_name"] if i_am_customer else r["customer_name"],
            "sub": r["category"] if i_am_customer else "Customer",
            "last_body": r["last_body"] or "",
            "last_time": r["last_time"] or r["created_at"],
        })
    return jsonify(result)


@app.get("/api/conversations/<int:conversation_id>/messages")
@login_required
def get_messages(conversation_id):
    my_conversation(conversation_id)
    after = request.args.get("after", type=int) or 0   # only messages newer than this id
    rows = get_db().execute(
        "SELECT * FROM messages WHERE conversation_id = ? AND id > ? ORDER BY id",
        (conversation_id, after)).fetchall()
    me_id = current_user()["id"]
    return jsonify([{"id": m["id"], "body": m["body"], "created_at": m["created_at"],
                     "mine": m["sender_id"] == me_id} for m in rows])


@app.post("/api/conversations/<int:conversation_id>/messages")
@login_required
def send_message(conversation_id):
    my_conversation(conversation_id)
    body = ((request.get_json(silent=True) or {}).get("body") or "").strip()
    if not body:
        return error("Message is empty.")
    if len(body) > 1000:
        return error("Message is too long (1000 characters max).")

    db = get_db()
    cursor = db.execute(
        "INSERT INTO messages (conversation_id, sender_id, body, created_at) VALUES (?, ?, ?, ?)",
        (conversation_id, current_user()["id"], body, now()))
    db.commit()
    return jsonify({"id": cursor.lastrowid, "body": body, "created_at": now(), "mine": True}), 201


# ------------------------------------------------------------
# SERVING THE WEBSITE FILES
# ------------------------------------------------------------
@app.route("/")
def home():
    return send_from_directory(BASE, "index.html")


@app.route("/<path:filename>")
def site_files(filename):
    if os.path.splitext(filename)[1].lower() not in PUBLIC_TYPES:
        abort(404)
    return send_from_directory(BASE, filename)


if __name__ == "__main__":
    init_db()
    app.run(debug=True)
