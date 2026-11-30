// ============================================================
// M Market: script.js
// One file for every page. Each section below only runs if the
// page it belongs to is open (we check by looking for an element).
// The backend is app.py, and we talk to it with fetch().
// ============================================================


// ------------------------------------------------------------
// HELPERS (small tools used all over this file)
// ------------------------------------------------------------

// Shortcut: $("id") finds an element on the page by its id
function $(id) {
  return document.getElementById(id);
}

// Talk to the backend. Returns the answer as an object.
// If the backend says something went wrong, we throw an Error with its message.
async function api(url, options) {
  const response = await fetch(url, options);
  const data = await response.json().catch(function () { return {}; });
  if (!response.ok) {
    const err = new Error(data.error || "Something went wrong. Please try again.");
    err.status = response.status;
    throw err;
  }
  return data;
}

// Send JSON to the backend (used for login, messages, etc.)
function postJSON(url, body) {
  return api(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {})
  });
}

// Stops people typing HTML into a name and breaking our page
function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

// "Emem Okon" -> "EO"
function initials(name) {
  const parts = name.trim().split(/\s+/);
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2);
  return letters.toUpperCase();
}

// Get a value from the address bar, e.g. chat.html?pro=3 -> getParam("pro") is "3"
function getParam(name) {
  return new URLSearchParams(window.location.search).get(name);
}

// Send the visitor to the login page, and bring them back here after
function goToLogin() {
  const here = window.location.pathname.split("/").pop() + window.location.search;
  window.location.href = "login.html?next=" + encodeURIComponent(here);
}


// ------------------------------------------------------------
// WHO IS LOGGED IN? (runs once, every page uses the answer)
// ------------------------------------------------------------
// Asks the backend "who am I?" and remembers the answer in `currentUser`.
// It is null when nobody is logged in.
let currentUser = null;

const userReady = api("/api/me")
  .then(function (user) { currentUser = user; })
  .catch(function () { currentUser = null; });

// Header link: "Login / Sign Up" becomes "Logout (Name)" when logged in
userReady.then(function () {
  const link = $("authLink");
  if (!link || !currentUser) return;

  const firstName = currentUser.name.split(" ")[0];
  link.textContent = "Logout (" + firstName + ")";
  link.href = "#";
  link.addEventListener("click", async function (event) {
    event.preventDefault();
    await postJSON("/api/logout");
    window.location.href = "index.html";
  });
});


// ------------------------------------------------------------
// HOME PAGE EXTRAS: scroll reveal + number counter
// ------------------------------------------------------------
// Elements with class "reveal" fade in when they scroll into view
const revealItems = document.querySelectorAll(".reveal");
if (revealItems.length > 0 && "IntersectionObserver" in window) {
  const revealObserver = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) {
        entry.target.classList.add("show");
        revealObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.15 });
  revealItems.forEach(function (item) { revealObserver.observe(item); });
} else {
  revealItems.forEach(function (item) { item.classList.add("show"); });
}

// The "15+" number counts up from 0 when you scroll to it
document.querySelectorAll(".count").forEach(function (el) {
  const target = Number(el.dataset.target);
  let started = false;

  function run() {
    if (started) return;
    started = true;
    let current = 0;
    const timer = setInterval(function () {
      current += 1;
      el.textContent = current;
      if (current >= target) clearInterval(timer);
    }, 70);
  }

  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (entries, observer) {
      if (entries[0].isIntersecting) { run(); observer.disconnect(); }
    }).observe(el);
  } else {
    el.textContent = target;
  }
});


// ------------------------------------------------------------
// PROFESSIONAL CARDS (home page "Trending" + services page)
// ------------------------------------------------------------
// Builds the HTML for one professional's card
function makeCard(pro) {
  const photo = pro.photos.length > 0
    ? '<img src="' + escapeHtml(pro.photos[0]) + '" alt="' + escapeHtml(pro.name) + '" />'
    : '<span class="no-photo">🏗️</span>';

  return '' +
    '<div class="card" data-category="' + escapeHtml(pro.category) + '">' +
      '<div class="card-img">' + photo +
        '<span class="card-tag">' + escapeHtml(pro.name) + '</span>' +
      '</div>' +
      '<div class="card-body">' +
        '<h3>' + escapeHtml(pro.category) + '</h3>' +
        '<p class="card-exp">' + escapeHtml(pro.experience) + ' experience</p>' +
        '<p class="loc">📍 ' + escapeHtml(pro.area) + '</p>' +
        '<a href="chat.html?pro=' + pro.id + '" class="card-msg">💬 Message</a>' +
      '</div>' +
    '</div>';
}

// Fetch professionals from the backend and put their cards in a grid
async function showProfessionals(grid, emptyMsg, params) {
  const query = new URLSearchParams(params).toString();
  try {
    const pros = await api("/api/professionals?" + query);
    grid.innerHTML = pros.map(makeCard).join("");
    emptyMsg.style.display = pros.length === 0 ? "block" : "none";
  } catch (err) {
    grid.innerHTML = "";
    emptyMsg.textContent = "Could not load professionals. Is the server running?";
    emptyMsg.style.display = "block";
  }
}


// ------------------------------------------------------------
// HOME PAGE: trending grid + search bar
// ------------------------------------------------------------
if ($("trendingGrid")) {
  showProfessionals($("trendingGrid"), $("trendingEmpty"), { limit: 10 });
}

// The search bar on the home page sends you to the services page with your words
if ($("searchBtn") && !$("servicesGrid")) {
  function goSearch() {
    const text = $("searchInput").value.trim();
    window.location.href = "services.html" + (text ? "?q=" + encodeURIComponent(text) : "");
  }
  $("searchBtn").addEventListener("click", goSearch);
  $("searchInput").addEventListener("keydown", function (event) {
    if (event.key === "Enter") goSearch();
  });
}


// ------------------------------------------------------------
// SERVICES PAGE: filter by category + search
// ------------------------------------------------------------
if ($("servicesGrid")) {
  // Start with whatever is in the address bar (?category=Plumbing&q=tiles)
  let activeCategory = getParam("category") || "All";
  let searchText = getParam("q") || "";
  $("searchInput").value = searchText;

  const chips = document.querySelectorAll(".chip");

  function highlightChip() {
    chips.forEach(function (chip) {
      chip.classList.toggle("active", chip.dataset.category === activeCategory);
    });
  }

  function refresh() {
    highlightChip();
    showProfessionals($("servicesGrid"), $("emptyMsg"), { category: activeCategory, q: searchText });
  }

  // Filter button opens and closes the panel
  $("filterBtn").addEventListener("click", function () {
    $("filterPanel").classList.toggle("open");
  });

  chips.forEach(function (chip) {
    chip.addEventListener("click", function () {
      activeCategory = chip.dataset.category;
      refresh();
    });
  });

  function doSearch() {
    searchText = $("searchInput").value.trim();
    refresh();
  }
  $("searchBtn").addEventListener("click", doSearch);
  $("searchInput").addEventListener("keydown", function (event) {
    if (event.key === "Enter") doSearch();
  });

  refresh();
}


// ------------------------------------------------------------
// LOGIN / SIGN UP PAGE
// ------------------------------------------------------------
if ($("authForm")) {
  let mode = "login";   // either "login" or "signup"

  function setMode(newMode) {
    mode = newMode;
    document.querySelectorAll(".auth-tab").forEach(function (tab) {
      tab.classList.toggle("active", tab.dataset.mode === mode);
    });
    $("nameField").hidden = mode === "login";
    $("authSubmit").textContent = mode === "login" ? "Log in" : "Create account";
    $("authPassword").autocomplete = mode === "login" ? "current-password" : "new-password";
    $("authError").hidden = true;
  }

  document.querySelectorAll(".auth-tab").forEach(function (tab) {
    tab.addEventListener("click", function () { setMode(tab.dataset.mode); });
  });

  // Links like login.html?mode=signup open the Sign up tab
  if (getParam("mode") === "signup") setMode("signup");

  // Already logged in? Skip this page.
  userReady.then(function () {
    if (currentUser) window.location.href = "index.html";
  });

  $("authForm").addEventListener("submit", async function (event) {
    event.preventDefault();
    $("authError").hidden = true;
    $("authSubmit").disabled = true;

    const details = {
      email: $("authEmail").value,
      password: $("authPassword").value
    };
    if (mode === "signup") details.name = $("authName").value;

    try {
      await postJSON(mode === "login" ? "/api/login" : "/api/signup", details);
      // Go back to the page they came from (or home)
      const next = getParam("next");
      window.location.href = next && !next.includes("//") ? next : "index.html";
    } catch (err) {
      $("authError").textContent = err.message;
      $("authError").hidden = false;
      $("authSubmit").disabled = false;
    }
  });
}


// ------------------------------------------------------------
// REGISTER PAGE
// ------------------------------------------------------------
if ($("registerForm")) {
  // You must be logged in to register
  userReady.then(function () {
    if (!currentUser) goToLogin();
    else if (currentUser.is_professional) {
      $("registerForm").hidden = true;
      $("successBox").hidden = false;
      $("successName").textContent = currentUser.name;
      document.querySelector("#successBox p").textContent =
        "You are already registered as a professional. Customers can find you and message you.";
    }
  });

  const form = $("registerForm");
  let chosenPhotos = [];   // the picture files the person picked

  // Show an error under a field (or clear it if message is "")
  function setError(fieldName, message) {
    const field = form.querySelector('[data-field="' + fieldName + '"]');
    field.classList.toggle("error", message !== "");
    field.querySelector(".error-msg").textContent = message;
  }

  // Character counter under the "about" box
  $("about").addEventListener("input", function () {
    $("aboutCount").textContent = $("about").value.length;
  });

  // "WhatsApp is the same as my phone" checkbox
  function syncWhatsapp() {
    if ($("sameAsPhone").checked) $("whatsapp").value = $("phone").value;
  }
  $("sameAsPhone").addEventListener("change", function () {
    $("whatsapp").disabled = $("sameAsPhone").checked;
    syncWhatsapp();
  });
  $("phone").addEventListener("input", syncWhatsapp);

  // Photo picker: keep up to 5 pictures and show small previews
  $("photos").addEventListener("change", function () {
    chosenPhotos = Array.from($("photos").files).slice(0, 5);
    $("previews").innerHTML = "";
    chosenPhotos.forEach(function (file) {
      const img = document.createElement("img");
      img.src = URL.createObjectURL(file);
      img.alt = "Preview";
      $("previews").appendChild(img);
    });
    setError("photos", $("photos").files.length > 5 ? "Only the first 5 photos will be used." : "");
  });

  // Check every field. Returns true only if everything is fine.
  function validate() {
    let ok = true;
    function check(fieldName, problem) {
      setError(fieldName, problem);
      if (problem) ok = false;
    }

    check("name", $("name").value.trim().length < 2 ? "Please enter your name or business name." : "");
    check("category", $("category").value === "" ? "Please choose your trade." : "");
    check("experience", $("experience").value === "" ? "Please choose your experience." : "");
    check("area", $("area").value.trim().length < 2 ? "Please enter your town or area." : "");

    const phoneDigits = $("phone").value.replace(/\D/g, "");
    check("phone", phoneDigits.length < 10 ? "Please enter a valid phone number." : "");

    const whatsappDigits = $("whatsapp").value.replace(/\D/g, "");
    check("whatsapp", $("whatsapp").value && whatsappDigits.length < 10 ? "That WhatsApp number looks too short." : "");

    const email = $("email").value.trim();
    check("email", email && !/^\S+@\S+\.\S+$/.test(email) ? "That email doesn't look right." : "");

    check("about", $("about").value.trim().length < 20 ? "Please write at least 20 characters about your work." : "");
    check("terms", $("terms").checked ? "" : "Please agree to the Terms and Privacy Policy.");

    return ok;
  }

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    $("formError").hidden = true;
    if (!validate()) return;

    // FormData packs the text fields AND the picture files together
    const data = new FormData();
    ["name", "category", "experience", "area", "phone", "whatsapp", "email", "about"].forEach(function (id) {
      data.append(id, $(id).value);
    });
    chosenPhotos.forEach(function (file) { data.append("photos", file); });

    $("submitBtn").disabled = true;
    $("submitBtn").textContent = "Submitting...";

    try {
      const result = await api("/api/professionals", { method: "POST", body: data });
      form.hidden = true;
      $("successName").textContent = result.name;
      $("successBox").hidden = false;
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      if (err.status === 401) { goToLogin(); return; }
      $("formError").textContent = err.message;
      $("formError").hidden = false;
      $("submitBtn").disabled = false;
      $("submitBtn").textContent = "Submit Registration";
    }
  });
}


// ------------------------------------------------------------
// MESSAGES PAGE (real chat between customers and professionals)
// ------------------------------------------------------------
if ($("chatApp")) {
  let activeId = null;       // the conversation that is open right now
  let lastMessageId = 0;     // newest message we have already shown
  let conversations = [];

  // "10:42" for a message time
  function timeText(isoText) {
    return new Date(isoText).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  // In the list: time if it was today, otherwise the date
  function listTime(isoText) {
    const date = new Date(isoText);
    const today = new Date();
    return date.toDateString() === today.toDateString()
      ? timeText(isoText)
      : date.toLocaleDateString([], { day: "numeric", month: "short" });
  }

  // Draw the list of conversations on the left
  function renderList() {
    if (conversations.length === 0) {
      $("convos").innerHTML = '<p class="chat-none">No conversations yet. Browse services and tap Message on a professional to start one.</p>';
      return;
    }
    $("convos").innerHTML = conversations.map(function (c) {
      return '' +
        '<button type="button" class="convo' + (c.id === activeId ? " active" : "") + '" data-id="' + c.id + '">' +
          '<div class="avatar">' + escapeHtml(initials(c.name)) + '</div>' +
          '<div class="convo-body">' +
            '<div class="convo-top">' +
              '<span class="convo-name">' + escapeHtml(c.name) + '</span>' +
              '<span class="convo-time">' + listTime(c.last_time) + '</span>' +
            '</div>' +
            '<div class="convo-preview">' + escapeHtml(c.last_body || "Say hello 👋") + '</div>' +
          '</div>' +
        '</button>';
    }).join("");
  }

  async function loadList() {
    conversations = await api("/api/conversations");
    renderList();
  }

  // Add one message bubble to the chat window
  function addBubble(message) {
    const bubble = document.createElement("div");
    bubble.className = "bubble " + (message.mine ? "me" : "them");
    bubble.innerHTML = escapeHtml(message.body) + '<span class="time">' + timeText(message.created_at) + '</span>';
    $("messages").appendChild(bubble);
    lastMessageId = Math.max(lastMessageId, message.id);
  }

  function scrollToBottom() {
    $("messages").scrollTop = $("messages").scrollHeight;
  }

  // Open one conversation
  async function openConversation(id) {
    activeId = id;
    lastMessageId = 0;
    const convo = conversations.find(function (c) { return c.id === id; });

    $("chatEmpty").hidden = true;
    $("chatWindow").hidden = false;
    $("chatApp").classList.add("open");            // on phones: show the chat, hide the list
    $("chatAvatar").textContent = initials(convo.name);
    $("chatName").textContent = convo.name;
    $("chatSub").textContent = convo.sub;
    $("messages").innerHTML = "";
    renderList();

    const messages = await api("/api/conversations/" + id + "/messages");
    messages.forEach(addBubble);
    scrollToBottom();
    $("chatText").focus();
  }

  // Every 3 seconds: look for new messages (this is how replies show up)
  async function checkForNew() {
    try {
      await loadList();
      if (activeId === null) return;
      const fresh = await api("/api/conversations/" + activeId + "/messages?after=" + lastMessageId);
      if (fresh.length > 0) {
        fresh.forEach(addBubble);
        scrollToBottom();
      }
    } catch (err) {
      // If the internet blinks, just try again on the next round
    }
  }

  // Clicking a conversation in the list
  $("convos").addEventListener("click", function (event) {
    const row = event.target.closest(".convo");
    if (row) openConversation(Number(row.dataset.id));
  });

  // "Back" arrow on phones
  $("backBtn").addEventListener("click", function () {
    $("chatApp").classList.remove("open");
    activeId = null;
    $("chatWindow").hidden = true;
    $("chatEmpty").hidden = false;
    renderList();
  });

  // Sending a message
  async function sendMessage() {
    const text = $("chatText").value.trim();
    if (text === "" || activeId === null) return;
    $("chatText").value = "";
    $("chatText").style.height = "auto";
    try {
      const saved = await postJSON("/api/conversations/" + activeId + "/messages", { body: text });
      addBubble(saved);
      scrollToBottom();
      loadList();
    } catch (err) {
      $("chatText").value = text;   // put the words back so nothing is lost
      alert(err.message);
    }
  }

  $("chatForm").addEventListener("submit", function (event) {
    event.preventDefault();
    sendMessage();
  });

  // Enter sends, Shift+Enter makes a new line
  $("chatText").addEventListener("keydown", function (event) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });

  // The typing box grows as you type
  $("chatText").addEventListener("input", function () {
    $("chatText").style.height = "auto";
    $("chatText").style.height = Math.min($("chatText").scrollHeight, 120) + "px";
  });

  // START: log-in check, load conversations, open the one from the link (?pro=3)
  userReady.then(async function () {
    if (!currentUser) { goToLogin(); return; }

    const proId = getParam("pro");
    let openId = null;

    if (proId) {
      try {
        const started = await postJSON("/api/conversations", { pro_id: Number(proId) });
        openId = started.id;
      } catch (err) {
        alert(err.message);
      }
    }

    await loadList();
    if (openId) openConversation(openId);
    setInterval(checkForNew, 3000);
  });
}
