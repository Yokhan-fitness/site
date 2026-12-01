(() => {
  const DEFAULT_MOTION_DURATION_MS = 0;
  const nav = document.querySelector(".nav");

  if (!nav) {
    return;
  }

  const groups = Array.from(nav.querySelectorAll(".nav__group"));
  const desktopQuery = window.matchMedia("(min-width: 64rem)");
  nav.removeAttribute("data-buffit-header-layout");
  document.body.classList.remove("is-nav-mobile-open");
  nav.classList.remove("is-nav-mobile-open");
  const hoverQuery = window.matchMedia("(hover: hover) and (pointer: fine)");
  let closeMotionTimerId;
  let closeTimerId;
  let switchTimerId;
  let openedByPointer = null;

  const getTrigger = (group) => group.querySelector(".nav__trigger");

  const syncScrollHeader = () => {
    const startValue = getComputedStyle(nav).getPropertyValue("--buffit-public-header-scroll-start").trim();
    const parsedStart = Number.parseFloat(startValue);
    let thresholdPx = 16;
    if (Number.isFinite(parsedStart) && parsedStart > 0) {
      if (startValue.endsWith("rem")) {
        const rootFontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        thresholdPx = parsedStart * rootFontSize;
      } else {
        thresholdPx = parsedStart;
      }
    }
    const isScrolled = window.scrollY > thresholdPx;
    nav.setAttribute("data-buffit-header-scrolled", isScrolled ? "true" : "false");
  };

  const hasOpenGroup = () => groups.some((group) => group.classList.contains("is-open"));

  const syncMenuState = () => {
    const isOpen = hasOpenGroup();
    document.body.classList.toggle("is-nav-menu-open", isOpen);
    nav.classList.toggle("is-nav-menu-open", isOpen);
  };

  const getDurationMilliseconds = (value, fallback) => {
    const duration = value.trim();
    const amount = Number.parseFloat(duration);

    if (!Number.isFinite(amount)) {
      return fallback;
    }

    if (duration.endsWith("ms")) {
      return amount;
    }

    if (duration.endsWith("s")) {
      return amount * 1000;
    }

    return amount;
  };

  const getMotionDuration = (tokenName) => getDurationMilliseconds(
    getComputedStyle(document.documentElement).getPropertyValue(tokenName),
    DEFAULT_MOTION_DURATION_MS,
  );

  const clearCloseMotionTimer = () => {
    window.clearTimeout(closeMotionTimerId);
  };

  const clearCloseTimer = () => {
    window.clearTimeout(closeTimerId);
  };

  const clearSwitchTimer = () => {
    window.clearTimeout(switchTimerId);
  };

  const setClosingState = (isClosing) => {
    clearCloseMotionTimer();
    document.body.classList.toggle("is-nav-menu-closing", isClosing);

    if (!isClosing) {
      return;
    }

    closeMotionTimerId = window.setTimeout(() => {
      document.body.classList.remove("is-nav-menu-closing");
    }, getMotionDuration("--motion-nav-surface"));
  };

  const setSwitchState = (isSwitching) => {
    clearSwitchTimer();
    document.body.classList.toggle("is-nav-switching", isSwitching);

    if (!isSwitching) {
      return;
    }

    switchTimerId = window.setTimeout(() => {
      document.body.classList.remove("is-nav-switching");
    }, getMotionDuration("--motion-nav-switch"));
  };

  const setControlId = (group, index) => {
    const trigger = getTrigger(group);
    const dropdown = group.querySelector(".nav__dropdown");

    if (!trigger || !dropdown) {
      return;
    }

    dropdown.id = dropdown.id || `nav-dropdown-${index + 1}`;
    trigger.setAttribute("aria-controls", dropdown.id);
  };

  const closeGroup = (group) => {
    const trigger = getTrigger(group);
    group.classList.remove("is-open");

    if (trigger) {
      trigger.setAttribute("aria-expanded", "false");
    }
  };

  const closeGroups = () => {
    openedByPointer = null;
    const shouldHoldClosingContext = hasOpenGroup();

    setSwitchState(false);
    groups.forEach(closeGroup);
    syncMenuState();
    setClosingState(shouldHoldClosingContext);
  };

  const openGroup = (group) => {
    const isSwitching = groups.some(
      (item) => item !== group && item.classList.contains("is-open"),
    );

    clearCloseTimer();
    setClosingState(false);
    setSwitchState(isSwitching);
    groups.filter((item) => item !== group).forEach(closeGroup);
    group.classList.add("is-open");

    const trigger = getTrigger(group);

    if (trigger) {
      trigger.setAttribute("aria-expanded", "true");
    }

    syncMenuState();
  };

  const toggleGroup = (group) => {
    if (group.classList.contains("is-open")) {
      closeGroups();
      return;
    }

    openGroup(group);
  };

  const closeFromOutside = (event) => {
    const target = event.target;

    if (!(target instanceof Node) || nav.contains(target)) {
      return;
    }

    closeGroups();
  };

  const closeFromEscape = (event) => {
    if (event.key !== "Escape") {
      return;
    }

    const openGroupItem = groups.find((group) => group.classList.contains("is-open"));
    const trigger = openGroupItem ? getTrigger(openGroupItem) : null;

    closeGroups();

    if (trigger) {
      trigger.focus();
    }
  };

  groups.forEach((group) => {
    const trigger = getTrigger(group);

    if (!trigger) {
      return;
    }

    trigger.setAttribute("aria-expanded", "false");

    trigger.addEventListener("click", (event) => {
      event.preventDefault();
      // A mouse can enter (and open) the group immediately before its click.
      // Keep that first click open; keyboard and subsequent clicks toggle it.
      if (openedByPointer === group && event.detail > 0) {
        openedByPointer = null;
        openGroup(group);
      } else {
        toggleGroup(group);
      }
    });

    group.addEventListener("pointerenter", () => {
      if (desktopQuery.matches && hoverQuery.matches) {
        if (!group.classList.contains("is-open")) openedByPointer = group;
        openGroup(group);
      }
    });
  });

  nav.addEventListener("pointerenter", () => {
    if (desktopQuery.matches && hoverQuery.matches) {
      clearCloseTimer();
    }
  });

  nav.addEventListener("pointerleave", () => {
    if (desktopQuery.matches && hoverQuery.matches) {
      clearCloseTimer();
      closeTimerId = window.setTimeout(
        closeGroups,
        getMotionDuration("--motion-nav-close-delay"),
      );
    }
  });

  nav.addEventListener("focusout", (event) => {
    const nextTarget = event.relatedTarget;

    if (!(nextTarget instanceof Node) || !nav.contains(nextTarget)) {
      closeGroups();
    }
  });

  groups.forEach(setControlId);
  desktopQuery.addEventListener("change", () => {
    closeGroups();
  });

  syncScrollHeader();
  window.addEventListener("scroll", syncScrollHeader, { passive: true });
  window.addEventListener("resize", syncScrollHeader, { passive: true });
  document.addEventListener("click", closeFromOutside);
  document.addEventListener("keydown", closeFromEscape);
})();

(() => {
  const quizzes = Array.from(document.querySelectorAll('[data-buffit-program-quiz="true"]'));
  if (!quizzes.length) return;

  for (const root of quizzes) {
    const steps = Array.from(root.querySelectorAll("[data-quiz-step]"));
    const outcomes = Array.from(root.querySelectorAll("[data-quiz-outcome]"));
    const stepLabelEl = root.querySelector("[data-quiz-step-label]");
    const trustLabelEl = root.querySelector("[data-quiz-trust-label]");
    const progressEl = root.querySelector("[data-quiz-progress]");
    const prefix = root.getAttribute("data-prefix") || "Диагностика";
    const trustText = root.getAttribute("data-trust") || "Без телефона и почты";
    const doneTrustText = root.getAttribute("data-done-trust") || "Контакты не запрашивались";
    const defaultOutcome = root.getAttribute("data-default-outcome") || (outcomes[0]?.getAttribute("data-outcome-key") || "");
    const totalSteps = steps.length;

    let currentStep = 0;
    let primaryOutcome = "";
    const chosenByStep = new Map();

    const syncSelectedClasses = () => {
      for (const btn of root.querySelectorAll("[data-quiz-option]")) {
        const sIdx = Number.parseInt(btn.getAttribute("data-step-index") || "0", 10);
        const optId = btn.getAttribute("data-option-id") || "";
        btn.classList.toggle("buffit-prog-quiz__tile--selected", chosenByStep.get(sIdx) === optId);
      }
    };

    const showStep = (idx) => {
      currentStep = Math.max(0, Math.min(totalSteps - 1, idx));
      for (const el of steps) {
        const sIdx = Number.parseInt(el.getAttribute("data-quiz-step") || "0", 10);
        el.hidden = sIdx !== currentStep;
      }
      for (const el of outcomes) {
        el.hidden = true;
      }
      if (stepLabelEl) stepLabelEl.textContent = `${prefix} · Шаг ${currentStep + 1} / ${totalSteps}`;
      if (trustLabelEl) trustLabelEl.textContent = trustText;
      if (progressEl) {
        progressEl.style.inlineSize = `${Math.round(((currentStep + 1) / totalSteps) * 100)}%`;
        progressEl.classList.remove("buffit-prog-quiz__progress-fill--stop");
      }
      syncSelectedClasses();
    };

    const showOutcome = (key) => {
      const target = outcomes.find((el) => el.getAttribute("data-outcome-key") === key) || outcomes[0];
      if (!target) return;
      for (const el of steps) el.hidden = true;
      for (const el of outcomes) el.hidden = el !== target;
      const isStop = target.getAttribute("data-outcome-stop") === "true";
      if (stepLabelEl) stepLabelEl.textContent = target.getAttribute("data-outcome-label") || "Готово";
      if (trustLabelEl) trustLabelEl.textContent = doneTrustText;
      if (progressEl) {
        progressEl.style.inlineSize = "100%";
        progressEl.classList.toggle("buffit-prog-quiz__progress-fill--stop", isStop);
      }
    };

    root.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const optBtn = target.closest("[data-quiz-option]");
      if (optBtn && root.contains(optBtn)) {
        const sIdx = Number.parseInt(optBtn.getAttribute("data-step-index") || "0", 10);
        const optId = optBtn.getAttribute("data-option-id") || "";
        const optOutcome = optBtn.getAttribute("data-outcome-key") || "";
        const isStop = optBtn.getAttribute("data-stop-signal") === "true";

        chosenByStep.set(sIdx, optId);
        syncSelectedClasses();

        if (isStop && optOutcome) {
          showOutcome(optOutcome);
          return;
        }
        if (sIdx === 0 && optOutcome) {
          primaryOutcome = optOutcome;
        }
        if (sIdx + 1 < totalSteps) {
          showStep(sIdx + 1);
          return;
        }
        const finalKey = optOutcome || primaryOutcome || defaultOutcome;
        showOutcome(finalKey);
        return;
      }

      if (target.closest("[data-quiz-back]")) {
        showStep(currentStep - 1);
        return;
      }

      if (target.closest("[data-quiz-restart]")) {
        primaryOutcome = "";
        chosenByStep.clear();
        showStep(0);
      }
    });

    showStep(0);
  }
})();
