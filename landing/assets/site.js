// Shared by both language pages (/ and /en/). Every text the visitor reads comes
// from the page itself; nothing here is language-specific.

(function () {
  // ===== CONFIG: public Vercel Blob store that serves the installers. =====
  // The store's public base URL (no trailing slash).
  var DOWNLOADS_BASE = "https://tympjxuqxtqztyzm.public.blob.vercel-storage.com";
  // ========================================================================

  // The download buttons stay disabled and the version badges hidden until
  // latest.json has loaded and validated: there are no hardcoded links, since
  // old versions are deleted from the store on every release.
  function setVersion(label) {
    Array.prototype.forEach.call(document.querySelectorAll(".version-badge"), function (el) {
      var text = el.querySelector("[data-version-text]") || el;
      text.textContent = label;
      el.hidden = false;
    });
  }

  // Highlight the button for the visitor's OS.
  var s = (navigator.platform || "") + (navigator.userAgent || "");
  var os = /Mac/i.test(s) ? "mac" : /Win/i.test(s) ? "win" : "mac";
  document.getElementById(os).classList.add("primary");

  var errorNote = document.getElementById("download-error");

  function enable(id, url) {
    var btn = document.getElementById(id);
    btn.href = url;
    btn.classList.remove("disabled");
    btn.removeAttribute("aria-disabled");
  }

  // latest.json: { version, mac, win, publishedAt }. Anything that does not
  // validate is rejected.
  function validUrl(u) {
    return typeof u === "string" && u.indexOf(DOWNLOADS_BASE + "/") === 0;
  }

  function load(retriesLeft) {
    fetch(DOWNLOADS_BASE + "/uniquemedia/latest.json")
      .then(function (r) { return r.ok ? r.json() : Promise.reject(); })
      .then(function (rel) {
        if (!rel || typeof rel.version !== "string" || !/^\d+\.\d+\.\d+$/.test(rel.version)) return Promise.reject();
        if (!validUrl(rel.mac) || !validUrl(rel.win)) return Promise.reject();
        enable("mac", rel.mac);
        enable("win", rel.win);
        setVersion("v" + rel.version);
        errorNote.hidden = true;
      })
      .catch(function () {
        errorNote.hidden = false;
        if (retriesLeft > 0) setTimeout(function () { load(retriesLeft - 1); }, 3000);
      });
  }
  load(1);
})();

// The sample clip and its timeline: the playhead and the highlighted step
// follow the video. It starts by itself only when it is on screen and the
// visitor has not asked for reduced motion.
(function () {
  var video = document.getElementById("demo-video");
  var demo = document.getElementById("demo");
  var button = document.getElementById("demo-play");
  var label = document.getElementById("demo-label");
  var icon = document.getElementById("demo-icon");
  var steps = Array.prototype.slice.call(demo.querySelectorAll(".step"));
  var LENGTH = 10; // seconds, the clip's own length
  var PLAY = "M8 5.5v13a1 1 0 0 0 1.54.84l10-6.5a1 1 0 0 0 0-1.68l-10-6.5A1 1 0 0 0 8 5.5Z";
  var PAUSE = "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z";
  var calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var stoppedByVisitor = false;
  var frame = 0;

  function paint() {
    var t = video.currentTime;
    demo.style.setProperty("--p", Math.min(1, t / (video.duration || LENGTH)).toFixed(4));
    steps.forEach(function (step, i) {
      var from = Number(step.dataset.at);
      var to = i + 1 < steps.length ? Number(steps[i + 1].dataset.at) : Infinity;
      step.classList.toggle("on", t >= from && t < to);
    });
  }
  function loop() { paint(); frame = requestAnimationFrame(loop); }
  function state() {
    var playing = !video.paused;
    label.textContent = playing ? button.dataset.pause : button.dataset.play;
    icon.setAttribute("d", playing ? PAUSE : PLAY);
    button.setAttribute("aria-pressed", String(playing));
    cancelAnimationFrame(frame);
    if (playing) loop();
  }
  function play() { var p = video.play(); if (p && p.catch) p.catch(function () {}); }

  video.addEventListener("play", state);
  video.addEventListener("pause", state);
  video.addEventListener("seeked", paint);
  button.addEventListener("click", function () {
    if (video.paused) { stoppedByVisitor = false; play(); } else { stoppedByVisitor = true; video.pause(); }
  });
  steps.forEach(function (step) {
    step.addEventListener("click", function () {
      var at = Number(step.dataset.at) + 0.05;
      // Before the first play there is nothing loaded to seek in.
      if (video.readyState < 1) {
        video.addEventListener("loadedmetadata", function () { video.currentTime = at; }, { once: true });
        video.load();
      } else {
        video.currentTime = at;
      }
      if (!calm && !stoppedByVisitor) play();
    });
  });
  if (!calm && "IntersectionObserver" in window) {
    new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { if (!stoppedByVisitor) play(); } else { video.pause(); }
      });
    }, { threshold: 0.35 }).observe(video);
  }
})();

// The language switch: plain links, so it works without this. Here the choice is
// remembered (the Russian page reads it before it sends an English browser to
// /en/) and the place on the page is kept.
(function () {
  var links = document.querySelectorAll("#lang a[data-lang]");
  Array.prototype.forEach.call(links, function (link) {
    link.addEventListener("click", function () {
      try { window.localStorage.setItem("uniquemedia.lang", link.dataset.lang); } catch (e) {}
      if (location.hash) link.href = link.getAttribute("href").split("#")[0] + location.hash;
    });
  });
})();
