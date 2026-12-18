(function () {
  "use strict";

  var CAMPAIGN = window.GFM_CAMPAIGN_CONFIG || {};
  var RAISED = 4500;
  var GOAL = Number(CAMPAIGN.goal) || 50000;
  var DONOR_COUNT = 21;
  var SLIDE_COUNT = 0;
  var storySlideIndex = -1;
  var AUTOPLAY_MS = 6000;
  var DRAG_THRESHOLD = 0.12;

  var track = document.getElementById("hero-track");
  var slider = document.getElementById("hero-slider");
  var dotsContainer = document.getElementById("hero-dots");
  var heroOverlay = document.querySelector(".hero__overlay");
  var toast = document.getElementById("toast");

  var PROGRESS_R = 44;
  var PROGRESS_C = 2 * Math.PI * PROGRESS_R;

  var currentIndex = 0;
  var autoplayTimer = null;

  var isDragging = false;
  var dragStartX = 0;
  var dragCurrentX = 0;
  var sliderWidth = 0;

  function buildMiloDonations() {
    return window.MILO_DONATIONS || [];
  }

  var DONATIONS = buildMiloDonations();
  DONOR_COUNT = DONATIONS.length;
  // Display raised amount is fixed for the campaign (donations list can differ slightly).
  RAISED = 3985;

  var DONOR_TICKS = [
    { type: "summary", text: "Lara Archetti + " + (DONOR_COUNT - 1) + " others donated" },
    { name: "Lara Archetti", amount: "18" },
    { name: "Anonymous", amount: "52" },
    { name: "ביאנה קריץ", amount: "15" },
    { name: "Charlie Wookey", amount: "10" },
    { name: "alexia georgiou", amount: "10" },
    { name: "James Morrison", amount: "8" },
    { name: "Priya Shah", amount: "8" },
    { name: "Marcus Lee", amount: "9" },
  ];

  function initProgress() {
    var pct = Math.min(100, Math.round((RAISED / GOAL) * 100));
    var visible = PROGRESS_C * (pct / 100);
    var gap = PROGRESS_C - visible;
    var rotation = pct * 3.6;

    var progressFill = document.getElementById("progress-fill");
    var progressBar = document.getElementById("progress-bar");
    var progressGradient = document.getElementById("progress-green-grad");
    var indicator = document.getElementById("progress-indicator");
    var sr = document.getElementById("progress-sr");

    if (progressFill) {
      progressFill.setAttribute("stroke-dasharray", "0 " + PROGRESS_C);
      progressFill.setAttribute("stroke-dashoffset", "0");
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          progressFill.setAttribute("stroke-dasharray", visible + " " + gap);
        });
      });
    }
    if (progressBar) {
      progressBar.setAttribute("aria-valuenow", String(pct));
      progressBar.setAttribute("aria-label", "Progress: " + pct + "%");
    }
    if (progressGradient) {
      progressGradient.setAttribute("gradientTransform", "rotate(" + (rotation - 90) + " 50 50)");
    }
    if (indicator) {
      indicator.setAttribute("transform", "rotate(0 50 50)");
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          indicator.setAttribute("transform", "rotate(" + rotation + " 50 50)");
        });
      });
    }
    if (sr) {
      sr.textContent = pct + "% complete";
    }
    var percentLabel = document.getElementById("progress-percent");
    if (percentLabel) {
      percentLabel.textContent = pct + "%";
    }
    var raisedEl = document.getElementById("raised-amount");
    if (raisedEl) {
      raisedEl.textContent = formatRaisedAmount(RAISED);
    }
    var goalEl = document.getElementById("goal-amount");
    if (goalEl) {
      goalEl.textContent = formatGoalAmount(GOAL);
    }
    var sheetRaised = document.querySelector(".donations-sheet__raised-highlight");
    if (sheetRaised) {
      sheetRaised.textContent = formatRaisedAmount(RAISED) + " raised";
    }
    var sheetGoal = document.querySelector(".donations-sheet__goal");
    if (sheetGoal) {
      sheetGoal.textContent = formatGoalAmount(GOAL);
    }
    var sheetProgressLabel = document.querySelector(".donations-sheet__progress-label");
    if (sheetProgressLabel) {
      sheetProgressLabel.textContent = pct + "%";
    }
    var sheetProgressArc = document.querySelector(".donations-sheet__progress-svg circle:last-child");
    if (sheetProgressArc) {
      var sheetVisible = PROGRESS_C * (pct / 100);
      sheetProgressArc.setAttribute("stroke-dasharray", "0 " + PROGRESS_C);
      sheetProgressArc.setAttribute("stroke-dashoffset", "0");
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          sheetProgressArc.setAttribute(
            "stroke-dasharray",
            sheetVisible + " " + (PROGRESS_C - sheetVisible)
          );
        });
      });
    }
  }

  function formatRaisedAmount(value) {
    return (
      "$" +
      Number(value)
        .toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })
        .replace(/\s/g, "\u00a0")
    );
  }

  function formatGoalAmount(value) {
    var n = Number(value);
    if (!Number.isFinite(n)) return formatRaisedAmount(0);
    if (n >= 1000) {
      var k = n / 1000;
      if (Number.isInteger(k)) return "$" + k + "K";
      return "$" + String(Math.round(k * 10) / 10) + "K";
    }
    return formatRaisedAmount(n);
  }

  function formatDonationAmount(amount) {
    return "$" + amount;
  }

  function createDonationItem(donation, orderIndex) {
    var li = document.createElement("li");
    li.className = "donation-item";
    li.setAttribute("data-amount", String(donation.amount));
    if (orderIndex !== undefined) {
      li.setAttribute("data-order", String(orderIndex));
    }
    if (donation.top) {
      li.setAttribute("data-top", "true");
    }

    var avatar = document.createElement("span");
    avatar.className = "donation-item__avatar";
    avatar.setAttribute("aria-hidden", "true");

    if (donation.anonymous) {
      avatar.classList.add("donation-item__avatar--anon");
      avatar.innerHTML = '<i class="bi bi-person-hearts donation-item__icon" aria-hidden="true"></i>';
    } else if (donation.avatar) {
      avatar.classList.add("donation-item__avatar--photo");
      avatar.innerHTML =
        '<img src="' +
        donation.avatar +
        '" alt="" width="48" height="48" loading="lazy" decoding="async">';
    } else {
      avatar.textContent = donation.initial || donation.name.charAt(0);
    }

    var body = document.createElement("div");
    body.className = "donation-item__body";

    var name = document.createElement("span");
    name.className = "donation-item__name";
    name.textContent = donation.name;

    var meta = document.createElement("span");
    meta.className = "donation-item__meta";
    meta.innerHTML =
      "<strong>" +
      formatDonationAmount(donation.amount) +
      "</strong>" +
      (donation.offline ? ' <span class="donation-item__offline">(offline donation)</span>' : "") +
      (donation.first ? " · 1st donor" : "") +
      " · " +
      donation.time;

    body.appendChild(name);
    body.appendChild(meta);
    li.appendChild(avatar);
    li.appendChild(body);
    return li;
  }

  function createDonationsPromoItem() {
    var li = document.createElement("li");
    li.className = "donations-sheet__promo";
    li.innerHTML =
      '<img class="donations-sheet__promo-image" src="https://www.gofundme.com/nextassets/campaign/smiling-faces.png" alt="" width="48" height="120" loading="lazy" aria-hidden="true">' +
      '<p class="donations-sheet__promo-text">Each gift brings hope — together, we create change.</p>' +
      '<a href="./checkout/index.html" class="donations-sheet__promo-btn">Donate</a>';
    return li;
  }

  function initDonationsLists() {
    var mainList = document.getElementById("donations-list");
    var sheetList = document.getElementById("donations-sheet-list");
    var badges = document.querySelectorAll(".donations__badge, .donations-sheet__badge");

    badges.forEach(function (badge) {
      badge.textContent = String(DONOR_COUNT);
    });

    var heroDonorCount = document.getElementById("hero-story-donor-count");
    if (heroDonorCount) {
      heroDonorCount.textContent = DONOR_COUNT + " donors";
    }

    if (mainList) {
      mainList.innerHTML = "";
      DONATIONS.slice(0, 5).forEach(function (donation, index) {
        mainList.appendChild(createDonationItem(donation, index));
      });
    }

    if (sheetList) {
      sheetList.innerHTML = "";
      var order = 0;
      DONATIONS.forEach(function (donation, index) {
        sheetList.appendChild(createDonationItem(donation, order++));
        if ((index + 1) % 14 === 0) {
          var promo = createDonationsPromoItem();
          promo.setAttribute("data-order", String(order++));
          sheetList.appendChild(promo);
        }
      });
    }
  }

  function initDonorTicker() {
    var el = document.getElementById("donor-ticker");
    if (!el) return;

    var ticks = DONOR_TICKS.slice();

    function shuffle(items) {
      for (var i = items.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var temp = items[i];
        items[i] = items[j];
        items[j] = temp;
      }
      return items;
    }

    ticks = shuffle(ticks);
    var index = 0;

    function formatTick(item) {
      if (item.type === "summary") return item.text;
      return item.name + " donated $" + item.amount;
    }

    function showNext() {
      el.classList.add("is-fading");
      setTimeout(function () {
        el.textContent = formatTick(ticks[index]);
        index += 1;
        if (index >= ticks.length) {
          ticks = shuffle(ticks);
          index = 0;
        }
        el.classList.remove("is-fading");
      }, 350);
    }

    el.textContent = formatTick(ticks[index]);
    index = 1;
    setInterval(showNext, 4000);
  }

  function initStoryToggle() {
    var btn = document.getElementById("story-toggle");
    var rest = document.getElementById("story-rest");
    if (!btn || !rest) return;

    btn.addEventListener("click", function () {
      if (rest.hidden) {
        rest.hidden = false;
        btn.remove();
      }
    });
  }

  function initHeroStoryReadMore() {
    var heroBtn = document.getElementById("hero-story-read-more");
    var storyBtn = document.getElementById("story-toggle");
    var storySection = document.querySelector(".story");
    if (!heroBtn) return;

    heroBtn.addEventListener("click", function () {
      if (storySection) {
        storySection.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      setTimeout(function () {
        if (storyBtn && storyBtn.isConnected) {
          storyBtn.click();
        }
      }, 400);
    });
  }

  function getHeroSlides() {
    if (!track) return [];
    return Array.prototype.slice.call(track.querySelectorAll(".hero__slide:not([hidden])"));
  }

  function refreshSlideMetrics() {
    if (!track) return;
    var slides = getHeroSlides();
    SLIDE_COUNT = slides.length;
    storySlideIndex = -1;
    slides.forEach(function (slide, i) {
      if (slide.classList.contains("hero__slide--story")) {
        storySlideIndex = i;
      }
    });
  }

  function getSlideDotLabel(index) {
    if (!track) return "Slide " + (index + 1);
    var slide = getHeroSlides()[index];
    if (!slide) return "Slide " + (index + 1);
    if (slide.classList.contains("hero__slide--story")) return "Story";
    if (slide.classList.contains("hero__slide--gif")) return "Video";
    return "Photo";
  }

  function buildDots() {
    refreshSlideMetrics();
    if (!dotsContainer || SLIDE_COUNT < 2) {
      if (dotsContainer) dotsContainer.hidden = true;
      return;
    }
    dotsContainer.hidden = false;
    dotsContainer.innerHTML = "";
    for (var i = 0; i < SLIDE_COUNT; i++) {
      var dot = document.createElement("button");
      dot.type = "button";
      dot.className = "hero__dot" + (i === 0 ? " is-active" : "");
      dot.setAttribute("role", "tab");
      dot.setAttribute("aria-label", getSlideDotLabel(i));
      dot.setAttribute("aria-selected", i === 0 ? "true" : "false");
      dot.dataset.index = String(i);
      dot.addEventListener("click", function () {
        goToSlide(parseInt(this.dataset.index, 10), true);
        resetAutoplay();
      });
      dotsContainer.appendChild(dot);
    }
  }

  function updateDots(index) {
    if (!dotsContainer) return;
    var dots = dotsContainer.querySelectorAll(".hero__dot");
    dots.forEach(function (dot, i) {
      var active = i === index;
      dot.classList.toggle("is-active", active);
      dot.setAttribute("aria-selected", active ? "true" : "false");
    });
  }

  function goToSlide(index, animate) {
    if (!track || SLIDE_COUNT < 1) return;
    currentIndex = ((index % SLIDE_COUNT) + SLIDE_COUNT) % SLIDE_COUNT;
    var offset = -currentIndex * 100;
    track.style.transition = animate ? "transform 0.35s ease" : "none";
    track.style.transform = "translateX(" + offset + "%)";
    var slides = getHeroSlides();
    slides.forEach(function (slide, i) {
      slide.classList.toggle("is-active", i === currentIndex);
    });
    updateDots(currentIndex);
    if (slider) {
      slider.classList.toggle("hero__slider--story-active", currentIndex === storySlideIndex);
    }
  }

  function resetAutoplay() {
    if (SLIDE_COUNT < 2) return;
    if (autoplayTimer) clearInterval(autoplayTimer);
    autoplayTimer = setInterval(function () {
      goToSlide(currentIndex + 1, true);
    }, AUTOPLAY_MS);
  }

  function toggleHeroOverlay() {
    if (!heroOverlay || currentIndex !== 0) return;
    heroOverlay.classList.toggle("is-hidden");
  }

  function onPointerDown(e) {
    if (!slider || SLIDE_COUNT < 2) return;
    if (e.target.closest(".hero-story__read-more, .hero-story__content a, .hero-story__content button")) {
      return;
    }
    isDragging = true;
    dragStartX = e.clientX;
    dragCurrentX = dragStartX;
    // Prefer cached width from ResizeObserver to avoid layout thrash mid-gesture.
    if (!sliderWidth) sliderWidth = slider.offsetWidth || 1;
    track.style.transition = "none";
    if (autoplayTimer) clearInterval(autoplayTimer);
    slider.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e) {
    if (!isDragging || !track) return;
    dragCurrentX = e.clientX;
    var delta = dragCurrentX - dragStartX;
    var base = -currentIndex * 100;
    var dragPct = (delta / sliderWidth) * 100;
    track.style.transform = "translateX(" + (base + dragPct) + "%)";
  }

  function onPointerEnd(e) {
    if (!isDragging) return;
    isDragging = false;
    try {
      slider.releasePointerCapture(e.pointerId);
    } catch (err) {}
    var delta = dragCurrentX - dragStartX;
    if (Math.abs(delta) > sliderWidth * DRAG_THRESHOLD) {
      goToSlide(currentIndex + (delta < 0 ? 1 : -1), true);
    } else {
      if (
        currentIndex === 0 &&
        !e.target.closest(".hero__dot, .hero-story__read-more, .hero-story__content button")
      ) {
        toggleHeroOverlay();
      }
      goToSlide(currentIndex, true);
    }
    resetAutoplay();
  }

  function initHeroSlider() {
    if (!slider || !track) return;
    refreshSlideMetrics();
    goToSlide(0, false);
    buildDots();
    resetAutoplay();

    function measureSliderWidth() {
      sliderWidth = slider.offsetWidth || 1;
    }
    // Measure once after layout settles, not interleaved with style writes.
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(function () {
        requestAnimationFrame(measureSliderWidth);
      });
    } else {
      setTimeout(measureSliderWidth, 0);
    }
    if (typeof ResizeObserver === "function") {
      var ro = new ResizeObserver(function () {
        measureSliderWidth();
      });
      ro.observe(slider);
    } else {
      window.addEventListener("resize", measureSliderWidth, { passive: true });
    }

    slider.addEventListener("pointerdown", onPointerDown);
    slider.addEventListener("pointermove", onPointerMove);
    slider.addEventListener("pointerup", onPointerEnd);
    slider.addEventListener("pointercancel", onPointerEnd);
  }

  function showToast(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    toast.classList.add("is-visible");
    setTimeout(function () {
      toast.classList.remove("is-visible");
      setTimeout(function () {
        toast.hidden = true;
      }, 300);
    }, 2500);
  }

  var SHARE_DISPLAY_URL = window.location.href.split("#")[0];
  var SHARE_HERO_IMAGE = (document.querySelector(".hero__slide-img") || {}).src || "";
  var shareSheetCurrentView = "main";

  function getShareUrl() {
    return window.location.href.split("#")[0];
  }

  function getShareDisplayUrl() {
    return SHARE_DISPLAY_URL;
  }

  function getShareTitle() {
    return CAMPAIGN.title || document.title;
  }

  function getShareText() {
    return CAMPAIGN.description || document.querySelector(".story__body")?.textContent?.trim() || document.title;
  }

  function getShareProgressPercent() {
    return Math.min(100, Math.round((RAISED / GOAL) * 100));
  }

  function getQrImageUrl(size) {
    var dim = size || 240;
    return (
      "https://api.qrserver.com/v1/create-qr-code/?size=" +
      dim +
      "x" +
      dim +
      "&data=" +
      encodeURIComponent(getShareUrl())
    );
  }

  function isMobileDevice() {
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
  }

  function openInstagramForStory() {
    var isAndroid = /Android/i.test(navigator.userAgent || "");
    var isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || "");

    function tryOpenInstagram() {
      if (isAndroid) {
        window.location.href =
          "intent://instagram.com/#Intent;package=com.instagram.android;scheme=https;end";
        return;
      }
      if (isIOS) {
        window.location.href = "instagram://story-camera";
        return;
      }
      window.location.href = "instagram://app";
    }

    var copyPromise = copyShareLink();
    if (copyPromise && typeof copyPromise.then === "function") {
      copyPromise.finally(tryOpenInstagram);
    } else {
      tryOpenInstagram();
    }

    setTimeout(function () {
      if (document.visibilityState === "visible") {
        window.open("https://www.instagram.com/", "_blank", "noopener,noreferrer");
      }
    }, 1200);
  }

  function handleStoryShare() {
    if (isMobileDevice()) {
      openInstagramForStory();
      return;
    }
    openShareStoryView();
  }

  function copyShareLink() {
    var url = getShareUrl();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(url).then(function () {
        showToast("Link copied");
      });
    }
    showToast("Copy this link: " + url);
    return Promise.resolve();
  }

  function shareCampaign() {
    var sheet = document.getElementById("share-sheet");
    if (sheet) {
      openShareSheet();
      return;
    }
    copyShareLink();
  }

  function setShareSheetView(viewName) {
    var sheet = document.getElementById("share-sheet");
    if (!sheet) return;
    shareSheetCurrentView = viewName || "main";
    sheet.querySelectorAll("[data-share-view]").forEach(function (view) {
      var isActive = view.getAttribute("data-share-view") === shareSheetCurrentView;
      view.hidden = !isActive;
    });
  }

  function refreshShareStoryPreview() {
    var raisedEl = document.getElementById("share-story-raised");
    var progressLabel = document.getElementById("share-story-progress-label");
    var progressArc = document.getElementById("share-story-progress-arc");
    var pct = getShareProgressPercent();
    if (raisedEl) {
      raisedEl.textContent = formatRaisedAmount(RAISED) + " raised";
    }
    if (progressLabel) {
      progressLabel.textContent = pct + "%";
    }
    if (progressArc) {
      var visible = PROGRESS_C * (pct / 100);
      progressArc.setAttribute("stroke-dasharray", visible + " " + (PROGRESS_C - visible));
    }
  }

  function refreshShareQrImages() {
    var storyQr = document.getElementById("share-story-qr");
    var posterQr = document.getElementById("share-qr-code");
    var qrUrl = getQrImageUrl(240);
    if (storyQr) storyQr.src = qrUrl;
    if (posterQr) posterQr.src = qrUrl;
  }

  function openShareStoryView() {
    refreshShareStoryPreview();
    refreshShareQrImages();
    setShareSheetView("story");
  }

  function openShareQrView() {
    refreshShareQrImages();
    setShareSheetView("qr");
  }

  function openShareSheet() {
    var sheet = document.getElementById("share-sheet");
    var urlEl = document.getElementById("share-sheet-url");
    if (!sheet) return;
    setShareSheetView("main");
    if (urlEl) urlEl.textContent = getShareDisplayUrl();
    sheet.hidden = false;
    requestAnimationFrame(function () {
      sheet.classList.add("is-open");
    });
    document.body.classList.add("share-sheet-open");
  }

  function closeShareSheet() {
    var sheet = document.getElementById("share-sheet");
    if (!sheet) return;
    sheet.classList.remove("is-open");
    document.body.classList.remove("share-sheet-open");
    setTimeout(function () {
      if (!sheet.classList.contains("is-open")) {
        sheet.hidden = true;
        setShareSheetView("main");
      }
    }, 320);
  }

  function loadImageForCanvas(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = function () {
        resolve(img);
      };
      img.onerror = function () {
        reject(new Error("Could not load image."));
      };
      img.src = src;
    });
  }

  function renderSharePosterCanvas() {
    var canvas = document.createElement("canvas");
    var width = 640;
    var height = 820;
    canvas.width = width;
    canvas.height = height;
    var ctx = canvas.getContext("2d");
    if (!ctx) return Promise.reject(new Error("Canvas not supported."));

    var gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, "#274a34");
    gradient.addColorStop(1, "#0b291a");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = "#acf86c";
    ctx.font = "bold 28px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("♥ gofundme", width / 2, 72);

    return loadImageForCanvas(getQrImageUrl(360))
      .then(function (qrImg) {
        var qrSize = 320;
        var qrX = (width - qrSize) / 2;
        var qrY = 110;
        ctx.fillStyle = "#ffffff";
        roundRect(ctx, qrX - 16, qrY - 16, qrSize + 32, qrSize + 32, 18);
        ctx.fill();
        ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);

        ctx.fillStyle = "rgba(255,255,255,0.92)";
        ctx.font = "22px sans-serif";
        ctx.fillText("Scan to donate to " + (CAMPAIGN.orgName || "Cats Rescue"), width / 2, qrY + qrSize + 56);

        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 28px sans-serif";
        ctx.fillText('"' + getShareTitle() + '"', width / 2, qrY + qrSize + 104);

        return canvas;
      });
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function downloadSharePoster() {
    renderSharePosterCanvas()
      .then(function (canvas) {
        var link = document.createElement("a");
        link.download = (location.pathname.split("/").filter(Boolean)[0] || "fundraiser") + "-qr.png";
        link.href = canvas.toDataURL("image/png");
        link.click();
        showToast("Image saved");
      })
      .catch(function () {
        showToast("Could not save image");
      });
  }

  function printSharePoster() {
    renderSharePosterCanvas()
      .then(function (canvas) {
        var dataUrl = canvas.toDataURL("image/png");
        var printWindow = window.open("", "_blank", "noopener,noreferrer");
        if (!printWindow) {
          showToast("Allow pop-ups to print poster");
          return;
        }
        printWindow.document.write(
          '<!DOCTYPE html><html><head><title>Print poster</title><style>body{margin:0;display:flex;justify-content:center;align-items:center;min-height:100vh;background:#fff}img{max-width:100%;height:auto}</style></head><body><img src="' +
            dataUrl +
            '" alt="Fundraiser QR poster" onload="window.print();"></body></html>'
        );
        printWindow.document.close();
      })
      .catch(function () {
        showToast("Could not print poster");
      });
  }

  function initShareSheet() {
    var sheet = document.getElementById("share-sheet");
    if (!sheet) return;

    var copyBtn = document.getElementById("share-sheet-copy");
    var printBtn = document.getElementById("share-qr-print");
    var saveBtn = document.getElementById("share-qr-save");
    var openTriggers = document.querySelectorAll("[data-share-open]");
    var closeTriggers = sheet.querySelectorAll("[data-share-close]");
    var backTriggers = sheet.querySelectorAll("[data-share-back]");
    var channelButtons = sheet.querySelectorAll("[data-share-channel]");

    openTriggers.forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        openShareSheet();
      });
    });

    closeTriggers.forEach(function (node) {
      node.addEventListener("click", closeShareSheet);
    });

    backTriggers.forEach(function (node) {
      node.addEventListener("click", function () {
        setShareSheetView("main");
      });
    });

    if (copyBtn) {
      copyBtn.addEventListener("click", function () {
        copyShareLink();
      });
    }

    if (printBtn) {
      printBtn.addEventListener("click", printSharePoster);
    }

    if (saveBtn) {
      saveBtn.addEventListener("click", downloadSharePoster);
    }

    channelButtons.forEach(function (btn) {
      btn.addEventListener("click", function () {
        var channel = btn.getAttribute("data-share-channel");
        var url = encodeURIComponent(getShareUrl());
        var text = encodeURIComponent(getShareText());
        var title = encodeURIComponent(getShareTitle());
        var shareWindow = null;

        if (channel === "facebook") {
          shareWindow = "https://www.facebook.com/sharer/sharer.php?u=" + url;
        } else if (channel === "whatsapp") {
          shareWindow = "https://wa.me/?text=" + encodeURIComponent(getShareText() + " " + getShareUrl());
        } else if (channel === "messenger") {
          shareWindow =
            "https://www.facebook.com/dialog/send?link=" +
            url +
            "&redirect_uri=" +
            url +
            "&app_id=87741124305";
        } else if (channel === "story") {
          handleStoryShare();
          return;
        } else if (channel === "email") {
          window.location.href =
            "mailto:?subject=" + title + "&body=" + encodeURIComponent(getShareText() + "\n\n" + getShareUrl());
          return;
        } else if (channel === "linkedin") {
          shareWindow = "https://www.linkedin.com/sharing/share-offsite/?url=" + url;
        } else if (channel === "x") {
          shareWindow = "https://twitter.com/intent/tweet?url=" + url + "&text=" + text;
        } else if (channel === "qr") {
          openShareQrView();
          return;
        } else if (channel === "widget") {
          copyShareLink();
          return;
        }

        if (shareWindow) {
          window.open(shareWindow, "_blank", "noopener,noreferrer");
        }
      });
    });
  }

  function showCheckoutLoading() {
    var overlay = document.getElementById("checkout-loading");
    if (!overlay) return;
    overlay.hidden = false;
    requestAnimationFrame(function () {
      overlay.classList.add("is-visible");
    });
    document.body.classList.add("checkout-loading-open");
  }

  function isCheckoutLink(href) {
    if (!href) return false;
    try {
      var url = new URL(href, window.location.href);
      if (url.origin !== window.location.origin) return false;
      return /\/checkout(?:\/index\.html)?$/.test(url.pathname);
    } catch (e) {
      return false;
    }
  }

  function initCheckoutNavigation() {
    document.addEventListener(
      "click",
      function (e) {
        var link = e.target.closest("a[href]");
        if (!link || e.defaultPrevented || e.button !== 0) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if (!isCheckoutLink(link.getAttribute("href"))) return;

        e.preventDefault();
        showCheckoutLoading();
        window.setTimeout(function () {
          window.location.assign(link.href);
        }, 120);
      },
      true
    );
  }

  function initFooterNavMore() {
    var btn = document.getElementById("footer-nav-more");
    var list = document.getElementById("footer-nav-resources");
    if (!btn || !list) return;

    function setExpanded(isExpanded) {
      btn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
      list.classList.toggle("is-collapsed", !isExpanded);
    }

    btn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      var isExpanded = btn.getAttribute("aria-expanded") === "true";
      setExpanded(!isExpanded);
    });
  }

  function initInfoSheets() {
    var sheet = document.getElementById("info-sheet");
    if (!sheet) return;

    var titleEl = document.getElementById("info-sheet-title");
    var textEl = document.getElementById("info-sheet-text");
    var closeTriggers = sheet.querySelectorAll("[data-info-close]");
    var triggers = document.querySelectorAll("[data-info-sheet]");

    var INFO_SHEETS = {
      doar: {
        title: "Donate",
        text: "Support this fundraiser with a secure, fast donation.",
      },
      categorias: {
        title: "Categories",
        text: "Explore fundraisers by cause: medical, emergencies, education, animals, and more.",
      },
      arrecadacao: {
        title: "Fundraising",
        text: "Start a fundraiser, share it with friends and family, and receive donations online.",
      },
      "comecar-gofundme": {
        title: "Start a fundraiser",
        text: "Get started in minutes: set your goal, tell your story, and publish.",
      },
      "arrecadacao-equipa": {
        title: "Team fundraising",
        text: "Invite friends to help organize, promote, and manage a campaign together.",
      },
      "blog-arrecadacao": {
        title: "Fundraising blog",
        text: "Read guides and inspiring stories to improve your results.",
      },
      sobre: {
        title: "About",
        text: "Learn more about helping people help each other through trusted fundraising.",
      },
      "como-funciona": {
        title: "How it works",
        text: "Create a fundraiser, share your link, and receive donations directly.",
      },
      "garantia-donativo": {
        title: "Donation Guarantee",
        text: "Eligible donations are protected if something goes wrong with the fundraiser.",
      },
      paises: {
        title: "Countries we serve",
        text: "Donors worldwide can support campaigns like this one from many countries.",
      },
      precos: {
        title: "Pricing",
        text: "No fee to start a fundraiser. A small fee may apply to each donation.",
      },
      "central-ajuda": {
        title: "Help Center",
        text: "Find answers, tutorials, and contact support.",
      },
      "sobre-gofundme": {
        title: "About " + (CAMPAIGN.orgName || "Cats Rescue"),
        text: "A fundraiser organized by " + (CAMPAIGN.orgName || "Cats Rescue") + ". " + (CAMPAIGN.description || "Every contribution supports this campaign."),
      },
      "centro-imprensa": {
        title: "Press center",
        text: "Press releases and media contact information.",
      },
      carreiras: {
        title: "Careers",
        text: "Join the team building tools for communities worldwide.",
      },
      "dicas-arrecadacao": {
        title: "Fundraising tips",
        text: "Practical strategies to grow visibility and keep supporters engaged.",
      },
      "ideias-arrecadacao": {
        title: "Fundraising ideas",
        text: "Examples and inspiration for different types of campaigns.",
      },
      "sites-arrecadacao": {
        title: "Fundraising platforms",
        text: "Compare platforms and choose the best option for your cause.",
      },
      "o-que-e-crowdfunding": {
        title: "What is crowdfunding?",
        text: "Many people contribute small amounts toward a shared goal.",
      },
      "por-que-gofundme": {
        title: "Why support this campaign",
        text: CAMPAIGN.description || "Your support helps this campaign reach its goal.",
      },
      faq: {
        title: "FAQ",
        text: "Common questions about campaigns, payments, and security.",
      },
      "historias-sucesso": {
        title: "Success stories",
        text: "Real campaigns that reached or exceeded their goals.",
      },
      "ajuda-contas": {
        title: "Help with bills",
        text: "Resources for personal expense and financial support campaigns.",
      },
      "ajuda-contas-medicas": {
        title: "Medical bill help",
        text: "Guidance for treatment, surgery, and hospital expense fundraisers.",
      },
      "ideias-campanhas-escolas": {
        title: "School campaign ideas",
        text: "Templates for school and classroom fundraising.",
      },
      "cao-servico": {
        title: "Service animals",
        text: "Information about fundraising for guide and assistance animals.",
      },
      "sites-crowdfunding": {
        title: "Crowdfunding sites",
        text: "Overview of major online crowdfunding platforms.",
      },
      termos: {
        title: "Terms",
        text: "Terms of use for this fundraising experience.",
      },
      "aviso-privacidade": {
        title: "Privacy Notice",
        text: "How we collect, use, and protect your personal data.",
      },
      "info-legal": {
        title: "Legal information",
        text: "Legal notices, company contacts, and regulatory information.",
      },
      "politica-cookies": {
        title: "Cookie Policy",
        text: "Details about cookies used on this site.",
      },
      "gerir-cookies": {
        title: "Manage cookie preferences",
        text: "Adjust which cookie categories you accept or reject.",
      },
      "escolhas-privacidade": {
        title: "Your privacy choices",
        text: "Control advertising and data sharing preferences where applicable.",
      },
    };

    function openSheet(id) {
      var data = INFO_SHEETS[id];
      if (!data) return;
      if (titleEl) titleEl.textContent = data.title;
      if (textEl) textEl.textContent = data.text;
      sheet.hidden = false;
      requestAnimationFrame(function () {
        sheet.classList.add("is-open");
      });
      document.body.classList.add("info-sheet-open");
    }

    function closeSheet() {
      sheet.classList.remove("is-open");
      document.body.classList.remove("info-sheet-open");
      setTimeout(function () {
        if (!sheet.classList.contains("is-open")) {
          sheet.hidden = true;
        }
      }, 320);
    }

    triggers.forEach(function (trigger) {
      trigger.addEventListener("click", function (e) {
        e.preventDefault();
        var id = trigger.getAttribute("data-info-sheet");
        if (id) openSheet(id);
      });
    });

    closeTriggers.forEach(function (trigger) {
      trigger.addEventListener("click", closeSheet);
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && sheet.classList.contains("is-open")) {
        closeSheet();
      }
    });
  }

  function initMessageSheet() {
    var sheet = document.getElementById("message-sheet");
    var openBtn = document.getElementById("organizer-message-btn");
    if (!sheet || !openBtn) return;

    var sendBtn = sheet.querySelector(".message-sheet__send");
    var input = sheet.querySelector(".message-sheet__input");
    var closeTriggers = sheet.querySelectorAll("[data-message-close]");

    function setLoading(isLoading) {
      sheet.classList.toggle("is-loading", isLoading);
    }

    function openSheet() {
      sheet.hidden = false;
      requestAnimationFrame(function () {
        sheet.classList.add("is-open");
      });
      document.body.classList.add("message-sheet-open");
    }

    function closeSheet() {
      sheet.classList.remove("is-open");
      document.body.classList.remove("message-sheet-open");
      setTimeout(function () {
        if (!sheet.classList.contains("is-open")) {
          sheet.hidden = true;
        }
      }, 320);
    }

    openBtn.addEventListener("click", openSheet);
    closeTriggers.forEach(function (trigger) {
      trigger.addEventListener("click", closeSheet);
    });

    if (sendBtn && input) {
      sendBtn.addEventListener("click", function () {
        if (sheet.classList.contains("is-loading")) return;
        if (!input.value.trim()) return;
        setLoading(true);
        setTimeout(function () {
          setLoading(false);
          input.value = "";
          closeSheet();
        }, 1200);
      });
    }

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && sheet.classList.contains("is-open")) {
        closeSheet();
      }
    });
  }

  function initDonationsSheet() {
    var sheet = document.getElementById("donations-sheet");
    var seeAllBtn = document.getElementById("donations-see-all");
    var seeTopBtn = document.getElementById("donations-see-top");
    if (!sheet) return;

    var tabs = sheet.querySelectorAll("[data-donations-tab]");
    var closeTriggers = sheet.querySelectorAll("[data-donations-close]");

    function filterList(mode) {
      var list = document.getElementById("donations-sheet-list");
      if (!list) return;
      var items = Array.from(list.children);

      if (mode === "top") {
        items.forEach(function (item) {
          if (item.classList.contains("donations-sheet__promo")) {
            item.classList.add("is-hidden");
            return;
          }
          item.classList.toggle("is-hidden", !item.hasAttribute("data-top"));
        });
        var topItems = items.filter(function (item) {
          return item.classList.contains("donation-item") && !item.classList.contains("is-hidden");
        });
        topItems.sort(function (a, b) {
          return Number(b.getAttribute("data-amount")) - Number(a.getAttribute("data-amount"));
        });
        topItems.forEach(function (item) {
          list.appendChild(item);
        });
        return;
      }

      items.sort(function (a, b) {
        return Number(a.getAttribute("data-order") || 0) - Number(b.getAttribute("data-order") || 0);
      });
      items.forEach(function (item) {
        item.classList.remove("is-hidden");
        list.appendChild(item);
      });
    }

    function openSheet(defaultTab) {
      var tabName = defaultTab || "all";
      tabs.forEach(function (tab) {
        var isActive = tab.dataset.donationsTab === tabName;
        tab.classList.toggle("is-active", isActive);
        tab.setAttribute("aria-selected", isActive ? "true" : "false");
      });
      filterList(tabName);
      sheet.hidden = false;
      requestAnimationFrame(function () {
        sheet.classList.add("is-open");
      });
      document.body.classList.add("donations-sheet-open");
    }

    function closeSheet() {
      sheet.classList.remove("is-open");
      document.body.classList.remove("donations-sheet-open");
      setTimeout(function () {
        if (!sheet.classList.contains("is-open")) {
          sheet.hidden = true;
        }
      }, 320);
    }

    tabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        tabs.forEach(function (t) {
          var active = t === tab;
          t.classList.toggle("is-active", active);
          t.setAttribute("aria-selected", active ? "true" : "false");
        });
        filterList(tab.dataset.donationsTab || "all");
      });
    });

    closeTriggers.forEach(function (trigger) {
      trigger.addEventListener("click", closeSheet);
    });

    if (seeAllBtn) {
      seeAllBtn.addEventListener("click", function () {
        openSheet("all");
      });
    }
    if (seeTopBtn) {
      seeTopBtn.addEventListener("click", function () {
        openSheet("top");
      });
    }

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && sheet.classList.contains("is-open")) {
        closeSheet();
      }
    });
  }

  function initCampaignBar() {
    var anchor = document.getElementById("campaign-bar-anchor");
    var bar = document.getElementById("campaign-bar");
    if (!anchor || !bar) return;

    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          bar.classList.toggle("is-fixed", !entry.isIntersecting);
        });
      },
      { root: null, threshold: 0, rootMargin: "0px 0px -1px 0px" }
    );

    observer.observe(anchor);
  }

  function initHeroImagePreload() {
    // Only warm the *next* slide on idle — avoids pulling every large asset up front.
    var slides = document.querySelectorAll(".hero__slide img");
    if (!slides.length) return;

    function warmNext() {
      var next = slides[1];
      if (!next || !next.getAttribute("src")) return;
      var pre = new Image();
      pre.decoding = "async";
      pre.src = next.getAttribute("src");
    }

    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(warmNext, { timeout: 4000 });
    } else {
      setTimeout(warmNext, 2500);
    }
  }

  function initCheckoutPreload() {
    var checkoutPath = "./checkout/index.html";
    var warmed = false;

    function addResourceHints() {
      var hints = [
        { rel: "prefetch", href: checkoutPath, as: "document" },
        { rel: "preconnect", href: "https://js.stripe.com" },
      ];
      hints.forEach(function (hint) {
        if (document.querySelector('link[rel="' + hint.rel + '"][href="' + hint.href + '"]')) return;
        var link = document.createElement("link");
        link.rel = hint.rel;
        link.href = hint.href;
        if (hint.as) link.as = hint.as;
        if (hint.href.indexOf("https://") === 0) link.crossOrigin = "anonymous";
        document.head.appendChild(link);
      });
    }

    function warmCheckout() {
      if (warmed) return;
      warmed = true;
      addResourceHints();
      try {
        fetch(checkoutPath, {
          credentials: "same-origin",
          cache: "force-cache",
          mode: "same-origin",
        }).catch(function () {});
      } catch (e) {}
    }

    // Defer Stripe/checkout warm-up until interaction or late idle (avoids unused preconnects).
    document.querySelectorAll('a[href*="checkout/index.html"], .btn--donate').forEach(function (node) {
      node.addEventListener("mouseenter", warmCheckout, { passive: true });
      node.addEventListener("touchstart", warmCheckout, { passive: true });
      node.addEventListener("focus", warmCheckout, { passive: true });
    });

    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(function () {
        setTimeout(warmCheckout, 5000);
      }, { timeout: 8000 });
    } else {
      setTimeout(warmCheckout, 8000);
    }
  }

  function initBackRedirectPrompt() {
    var sheet = document.getElementById('backredirect-sheet');
    if (!sheet) return;

    var closeTriggers = sheet.querySelectorAll('[data-backredirect-close]');
    var historyEnabled = true;

    function lockHistory() {
      if (!historyEnabled) return;
      try {
        window.history.pushState({ gfmBackRedirect: true }, '', window.location.href);
      } catch (e) {}
    }

    function openSheet() {
      if (!historyEnabled) return;
      sheet.hidden = false;
      requestAnimationFrame(function () {
        sheet.classList.add('is-open');
      });
      document.body.classList.add('backredirect-sheet-open');
    }

    function closeSheet() {
      sheet.classList.remove('is-open');
      document.body.classList.remove('backredirect-sheet-open');
      setTimeout(function () {
        if (!sheet.classList.contains('is-open')) {
          sheet.hidden = true;
        }
      }, 320);
    }

    closeTriggers.forEach(function (node) {
      node.addEventListener('click', closeSheet);
    });

    window.addEventListener('popstate', function () {
      if (!historyEnabled) return;
      lockHistory();
      openSheet();
    });

    lockHistory();
  }

  function parseDisplayedDollar(value) {
    var normalized = String(value || "").replace(/[^0-9.]/g, "");
    if (!normalized) return 50000;
    var parsed = Number(normalized);
    if (/k/i.test(String(value || ""))) parsed *= 1000;
    return Number.isFinite(parsed) ? parsed : 50000;
  }

  function refreshDynamicProgress() {
    var goalEl = document.getElementById("goal-amount");
    var raisedEl = document.getElementById("raised-amount");
    var goalDollars = goalEl ? parseDisplayedDollar(goalEl.textContent) : 50000;
    GOAL = goalDollars;
    RAISED = Math.round(goalDollars * 0.09);
    if (raisedEl) raisedEl.textContent = formatRaisedAmount(RAISED);
  }

  document.querySelectorAll("[data-share]").forEach(function (btn) {
    btn.addEventListener("click", shareCampaign);
  });

  refreshDynamicProgress();
  initProgress();
  initDonationsLists();
  initDonorTicker();
  initStoryToggle();
  initHeroStoryReadMore();
  initHeroSlider();
  initFooterNavMore();
  initInfoSheets();
  initMessageSheet();
  initDonationsSheet();
  initCampaignBar();
  initHeroImagePreload();
  initCheckoutPreload();
  initCheckoutNavigation();
  initShareSheet();
  initBackRedirectPrompt();
})();
