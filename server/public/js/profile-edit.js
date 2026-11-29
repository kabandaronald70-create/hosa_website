(() => {
  "use strict";

  const form = document.querySelector("#profile-edit-form");
  if (!form) return;

  const panels = [...form.querySelectorAll("[data-step-panel]")];
  const tabs = [...document.querySelectorAll("[data-step-target]")];
  const previousButton = form.querySelector("[data-step-previous]");
  const nextButton = form.querySelector("[data-step-next]");
  const submitButton = form.querySelector("[data-profile-submit]");
  const progressBar = document.querySelector("[data-progress-bar]");
  const counter = document.querySelector("[data-step-counter]");

  const totalSteps = panels.length;
  const informationSteps = totalSteps - 1;

  let currentStep = 1;
  let submitting = false;

  function panelFor(step) {
    return panels.find(
      (panel) => Number(panel.dataset.stepPanel) === step,
    );
  }

  function showStep(step, focusHeading = false) {
    if (step < 1 || step > totalSteps) return;

    currentStep = step;

    panels.forEach((panel) => {
      const active = Number(panel.dataset.stepPanel) === step;
      panel.hidden = !active;
      panel.classList.toggle("is-active", active);
    });

    tabs.forEach((tab) => {
      const tabStep = Number(tab.dataset.stepTarget);

      tab.classList.toggle("is-active", tabStep === step);
      tab.classList.toggle("is-complete", tabStep < step);
      tab.setAttribute(
        "aria-current",
        tabStep === step ? "step" : "false",
      );
    });

    if (previousButton) previousButton.hidden = step === 1;
    if (nextButton) nextButton.hidden = step === totalSteps;
    if (submitButton) submitButton.hidden = step !== totalSteps;

    if (progressBar) {
      progressBar.style.width = `${(step / totalSteps) * 100}%`;
    }

    if (counter) {
      counter.textContent = `Step ${step} of ${totalSteps}`;
    }

    if (focusHeading) {
      const heading = panelFor(step)?.querySelector("h3");
      heading?.setAttribute("tabindex", "-1");
      heading?.focus();
    }
  }

  function setConditional(name, visible) {
    const wrapper = form.querySelector(
      `[data-conditional="${name}"]`,
    );

    if (!wrapper) return;

    wrapper.hidden = !visible;

    wrapper.querySelectorAll("input, select, textarea").forEach((field) => {
      field.disabled = !visible;

      if (!visible) {
        field.setCustomValidity("");
      }
    });
  }

  function updateConditionals() {
    const schoolStatus = form.elements.school_status?.value || "";
    const lastClass = form.elements.last_class_attended?.value || "";
    const schoolHouse = form.elements.school_house?.value || "";
    const examinationLevel =
      form.elements.examination_level?.value || "";
    const townCity = form.elements.town_city?.value || "";
    const nationality = form.elements.nationality?.value || "";
    const preferredContact =
      form.elements.preferred_contact?.value || "";

    const businessOwner = form.querySelector(
      'input[name="business_owner"][type="checkbox"]',
    );

    setConditional(
      "old-student",
      schoolStatus === "old_student",
    );

    setConditional(
      "current-student",
      schoolStatus === "current_student",
    );

    setConditional(
      "class-explanation",
      ["other", "not_sure"].includes(lastClass),
    );

    setConditional(
      "school-house-other",
      schoolHouse === "Other",
    );

    setConditional(
      "examination-other",
      examinationLevel === "other",
    );

    setConditional(
      "town-city-other",
      townCity === "Other",
    );

    setConditional(
      "nationality-other",
      nationality === "Other",
    );

    setConditional(
      "business-details",
      Boolean(businessOwner?.checked),
    );

    return preferredContact;
  }

  function clearStepErrors(panel) {
    panel.querySelectorAll(".has-error").forEach((field) => {
      field.classList.remove("has-error");
    });

    panel.querySelectorAll("input, select, textarea").forEach((field) => {
      field.setCustomValidity("");
      field.removeAttribute("aria-invalid");
    });
  }

  function failField(field, message) {
    if (!field) return false;

    field.setCustomValidity(message);
    field.setAttribute("aria-invalid", "true");
    field.reportValidity();
    field.focus();

    return false;
  }

  function requireValue(name, message) {
    const field = form.elements[name];

    if (!field || field.disabled) return true;

    if (!String(field.value || "").trim()) {
      return failField(field, message);
    }

    return true;
  }

  function validateSchoolStep() {
    // These conditional fields are validated regardless of school status.
    if (
      ["other", "not_sure"].includes(
        form.elements.last_class_attended?.value,
      ) &&
      !requireValue(
        "last_class_explanation",
        "Please explain your last class.",
      )
    ) {
      return false;
    }

    if (
      form.elements.school_house?.value === "Other" &&
      !requireValue(
        "school_house_other",
        "Please specify your school house.",
      )
    ) {
      return false;
    }

    if (
      form.elements.examination_level?.value === "other" &&
      !requireValue(
        "examination_level_other",
        "Please specify your examination level.",
      )
    ) {
      return false;
    }

    const status = form.elements.school_status?.value || "";

    // Preserve legacy school records when their status is unknown.
    // Do not silently classify them as current or former students.
    if (!["old_student", "current_student"].includes(status)) {
      return true;
    }

    const requiredFields = status === "old_student"
      ? [
          "admission_year",
          "last_class_attended",
          "completion_year",
        ]
      : [
          "admission_year",
          "last_class_attended",
          "expected_completion_year",
        ];

    for (const name of requiredFields) {
      if (!requireValue(
        name,
        "This field is required for the selected school status.",
      )) {
        return false;
      }
    }

    const admission = Number(form.elements.admission_year?.value);

    const completionField = status === "old_student"
      ? form.elements.completion_year
      : form.elements.expected_completion_year;

    if (
      admission &&
      completionField?.value &&
      Number(completionField.value) < admission
    ) {
      return failField(
        completionField,
        "Completion year cannot precede admission year.",
      );
    }

    if (
      status === "old_student" &&
      form.elements.expected_completion_year?.value
    ) {
      return failField(
        form.elements.expected_completion_year,
        "Former students should not have an expected completion year.",
      );
    }

    if (
      status === "current_student" &&
      form.elements.completion_year?.value
    ) {
      return failField(
        form.elements.completion_year,
        "Current students should not have a completion year.",
      );
    }

    return true;
  }
  function validateContactStep() {
    if (
      form.elements.town_city?.value === "Other" &&
      !requireValue(
        "town_city_other",
        "Please specify your town or city.",
      )
    ) {
      return false;
    }

    if (
      form.elements.nationality?.value === "Other" &&
      !requireValue(
        "nationality_other",
        "Please specify your nationality.",
      )
    ) {
      return false;
    }

    const preferredContact =
      form.elements.preferred_contact?.value;

    if (
      preferredContact === "whatsapp" &&
      !requireValue(
        "whatsapp_phone",
        "Enter your WhatsApp number to use WhatsApp as your preferred contact.",
      )
    ) {
      return false;
    }

    return true;
  }

  function validateProfessionalStep() {
    const businessOwner = form.querySelector(
      'input[name="business_owner"][type="checkbox"]',
    );

    if (!businessOwner?.checked) return true;

    if (!requireValue(
      "business_name",
      "Enter your business name.",
    )) {
      return false;
    }

    if (!requireValue(
      "business_category",
      "Select or enter your business category.",
    )) {
      return false;
    }

    return true;
  }

  function validateStep(step) {
    const panel = panelFor(step);
    if (!panel) return true;

    updateConditionals();
    clearStepErrors(panel);

    // Validate native constraints for enabled controls in this step.
    const fields = [
      ...panel.querySelectorAll("input, select, textarea"),
    ];

    for (const field of fields) {
      if (
        field.disabled ||
        field.closest("[hidden]") ||
        !field.willValidate
      ) {
        continue;
      }

      if (!field.checkValidity()) {
        field.setAttribute("aria-invalid", "true");
        field.reportValidity();
        field.focus();
        return false;
      }
    }

    if (step === 1) {
      for (const name of ["first_name", "last_name"]) {
        const field = form.elements[name];

        if (field && field.value.trim().length < 2) {
          return failField(
            field,
            "Please enter at least two characters.",
          );
        }
      }
    }

    if (step === 2 && !validateSchoolStep()) {
      return false;
    }

    if (step === 3 && !validateContactStep()) {
      return false;
    }

    if (step === 4 && !validateProfessionalStep()) {
      return false;
    }

    return true;
  }

  function validateThroughStep(targetStep) {
    const lastStep = Math.min(targetStep, informationSteps);

    for (let step = 1; step <= lastStep; step += 1) {
      // Reveal the panel before browser validation tries to focus a field.
      showStep(step);

      if (!validateStep(step)) {
        showStep(step, true);
        return false;
      }
    }

    return true;
  }

  nextButton?.addEventListener("click", () => {
    if (!validateStep(currentStep)) return;

    showStep(currentStep + 1, true);
  });

  previousButton?.addEventListener("click", () => {
    showStep(currentStep - 1, true);
  });

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = Number(tab.dataset.stepTarget);

      if (target < 1 || target > totalSteps) return;

      if (target <= currentStep) {
        showStep(target, true);
        return;
      }

      if (!validateThroughStep(target - 1)) return;

      showStep(target, true);
    });
  });

  [
    "school_status",
    "last_class_attended",
    "school_house",
    "examination_level",
    "town_city",
    "nationality",
  ].forEach((name) => {
    form.elements[name]?.addEventListener(
      "change",
      updateConditionals,
    );
  });

  form.elements.preferred_contact?.addEventListener(
    "change",
    updateConditionals,
  );

  form.querySelector(
    'input[name="business_owner"][type="checkbox"]',
  )?.addEventListener("change", updateConditionals);

  // Clear a custom validation message when the member corrects its field.
  form.addEventListener("input", (event) => {
    if (event.target instanceof HTMLElement) {
      event.target.setCustomValidity("");
      event.target.removeAttribute("aria-invalid");
    }
  });

  form.addEventListener("change", (event) => {
    if (event.target instanceof HTMLElement) {
      event.target.setCustomValidity("");
      event.target.removeAttribute("aria-invalid");
    }
  });

  form.addEventListener("submit", (event) => {
    if (submitting) return;

    updateConditionals();

    // Validate all information steps, not just the visible Review step.
    if (!validateThroughStep(informationSteps)) {
      event.preventDefault();
      return;
    }

    submitting = true;

    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "Saving profile...";
    }
  });

  // If the server re-rendered the form with validation errors,
  // display the first affected step.
  const firstServerError = form.querySelector(".profile-field-error");

  if (firstServerError) {
    const errorPanel = firstServerError.closest("[data-step-panel]");

    if (errorPanel) {
      showStep(Number(errorPanel.dataset.stepPanel));
    }
  }

  updateConditionals();
  showStep(currentStep);
})();
