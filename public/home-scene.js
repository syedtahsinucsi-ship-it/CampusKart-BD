/* Three first-screen scenes built from the existing catalogue photographs. */
(function () {
  "use strict";
  const stage = document.getElementById("market-scene");
  if (!stage) return;
  const slides = {
    study: { title: "Study gear", photo: "calculator", alt: "Scientific calculator", category: "Study essentials" },
    tech: { title: "Tech", photo: "headphones", alt: "Wireless over-ear headphones", category: "Tech & accessories" },
    carry: { title: "Everyday carry", photo: "backpack", alt: "Campus backpack", category: "Everyday carry" },
  };
  const buttons = Array.from(stage.querySelectorAll("[data-scene-slide]"));
  const heading = stage.querySelector(".scene-headline");
  const picture = stage.querySelector(".scene-photo");
  const photo = stage.querySelector("#scene-photo-image");
  const product = stage.querySelector(".scene-product-motion");
  const browse = stage.querySelector("#scene-browse");
  const wipe = stage.querySelector(".scene-wipe");
  const status = stage.querySelector("#scene-status");
  const gentle = matchMedia("(prefers-reduced-motion: reduce)");
  const pointer = matchMedia("(hover: hover) and (pointer: fine)");
  let current = "study";
  let requested = current;
  let moving = false;
  let touchStart;

  function paintContent(key) {
    const { title, photo: image, alt, category } = slides[key];
    heading.setAttribute("aria-label", title);
    heading.dataset.layout = key;
    heading.replaceChildren(...title.toUpperCase().split(" ").map((text) => {
      const word = document.createElement("span");
      word.className = "scene-word";
      word.setAttribute("aria-hidden", "true");
      for (const character of text) {
        const letter = document.createElement("span");
        letter.className = "scene-letter";
        letter.textContent = character;
        word.append(letter);
      }
      return word;
    }));
    photo.setAttribute("href", "images/market-" + image + ".webp");
    photo.setAttribute("clip-path", "url(#scene-cut-" + image + ")");
    picture.setAttribute("aria-label", alt);
    browse.href = "shop.html?category=" + encodeURIComponent(category);
    buttons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.sceneSlide === key)));
  }

  function tumble(outgoing) {
    const letters = Array.from(heading.querySelectorAll(".scene-letter"));
    return letters.map((letter, index) => {
      const side = index % 2 === 0 ? 1 : -1;
      const rest = { opacity: 1, transform: "translate3d(0,0,0) rotate(0deg)" };
      const displaced = outgoing
        ? { opacity: 0, transform: `translate3d(${side * 10}%,135%,0) rotate(${side * 34}deg)` }
        : { opacity: 0, transform: `translate3d(${side * 19}%,-104%,0) rotate(${side * 33}deg)` };
      return letter.animate(outgoing ? [rest, displaced] : [displaced, rest], {
        duration: outgoing ? 294 : 448,
        delay: index * (outgoing ? 7 : 14),
        easing: outgoing ? "cubic-bezier(.42,0,.94,.46)" : "cubic-bezier(.17,.8,.25,1)",
        fill: "both",
      });
    });
  }

  const finished = (animations) => Promise.all(animations.map((animation) => animation.finished));
  const reset = (animations) => animations.forEach((animation) => animation.cancel());

  async function transition(next) {
    if (typeof stage.animate !== "function") {
      stage.dataset.tone = next;
      paintContent(next);
      return;
    }
    if (gentle.matches) {
      const faded = [heading, product].map((element) => element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 90, fill: "forwards" }));
      await finished(faded);
      stage.dataset.tone = next;
      paintContent(next);
      reset(faded);
      await finished([heading, product].map((element) => element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 130 })));
      return;
    }
    wipe.hidden = false;
    wipe.dataset.tone = next;
    const sweep = wipe.animate([
      { clipPath: "polygon(0 0,0 0,-24% 100%,0 100%)" },
      { clipPath: "polygon(0 0,124% 0,100% 100%,0 100%)" },
    ], { duration: 550, easing: "cubic-bezier(.47,.05,.15,1)", fill: "both" });
    const skin = sweep.finished.then(() => {
      stage.dataset.tone = next;
      wipe.hidden = true;
      sweep.cancel();
    });
    const exit = tumble(true);
    exit.push(product.animate([
      { opacity: 1, transform: "translate3d(0,0,0) rotate(0deg)" },
      { opacity: 0, transform: "translate3d(-15%,22%,0) rotate(-18deg)" },
    ], { duration: 285, easing: "ease-in", fill: "forwards" }));
    await finished(exit);
    paintContent(next);
    reset(exit);
    const enter = tumble(false);
    enter.push(product.animate([
      { opacity: 0, transform: "translate3d(20%,-13%,0) rotate(23deg) scale(.86)" },
      { opacity: 1, transform: "translate3d(-2%,1%,0) rotate(-3deg) scale(1.015)", offset: .76 },
      { opacity: 1, transform: "translate3d(0,0,0) rotate(0deg) scale(1)" },
    ], { duration: 625, easing: "cubic-bezier(.2,.74,.24,1)", fill: "both" }));
    await Promise.all([skin, finished(enter)]);
    reset(enter);
  }

  async function choose(key) {
    requested = key;
    if (moving) return;
    moving = true;
    while (requested !== current) {
      const next = requested;
      stage.dataset.moving = "true";
      await transition(next);
      current = next;
      status.textContent = slides[next].title + " is selected.";
    }
    delete stage.dataset.moving;
    moving = false;
  }

  function step(amount, focusButton = false) {
    const index = buttons.findIndex((button) => button.dataset.sceneSlide === requested);
    const next = buttons[(index + amount + buttons.length) % buttons.length];
    if (focusButton) next.focus({ preventScroll: true });
    void choose(next.dataset.sceneSlide);
  }

  buttons.forEach((button) => button.addEventListener("click", () => void choose(button.dataset.sceneSlide)));
  document.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key) || event.altKey || event.metaKey || event.ctrlKey ||
        event.defaultPrevented || document.querySelector("dialog[open]") ||
        event.target.closest?.("input,select,textarea,[contenteditable],.header-account-menu") ||
        stage.getBoundingClientRect().bottom < innerHeight / 2) return;
    event.preventDefault();
    step(event.key === "ArrowRight" ? 1 : -1, event.target.matches?.("[data-scene-slide]"));
  });

  stage.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch" || !event.isPrimary || event.target.closest("button,a,input")) return;
    touchStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  stage.addEventListener("pointerup", (event) => {
    if (touchStart?.id !== event.pointerId) return;
    const x = event.clientX - touchStart.x;
    const y = event.clientY - touchStart.y;
    touchStart = undefined;
    if (Math.abs(x) >= 47 && Math.abs(x) > Math.abs(y) * 1.25) step(x < 0 ? 1 : -1);
  });
  stage.addEventListener("pointercancel", () => { touchStart = undefined; });
  stage.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || !pointer.matches || gentle.matches) return;
    const { left, top, width, height } = stage.getBoundingClientRect();
    const x = (event.clientX - left) / width - .5;
    const y = (event.clientY - top) / height - .5;
    stage.style.setProperty("--scene-pan-x", `${x * 26}px`);
    stage.style.setProperty("--scene-pan-y", `${y * 18}px`);
    stage.style.setProperty("--scene-pan-turn", `${x * 7}deg`);
  });
  stage.addEventListener("pointerleave", () => {
    for (const variable of ["--scene-pan-x", "--scene-pan-y", "--scene-pan-turn"]) stage.style.removeProperty(variable);
  });

  paintContent(current);
  for (const slide of Object.values(slides)) {
    if (slide.photo === slides[current].photo) continue;
    const preload = new Image();
    preload.src = "images/market-" + slide.photo + ".webp";
  }
})();
