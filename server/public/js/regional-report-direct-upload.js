(() => {
  "use strict";

  const forms = document.querySelectorAll("[data-regional-report-direct-upload]");
  const MAX_FILE_BYTES = 10 * 1024 * 1024;

  function showStatus(element, message, isError = false) {
    element.textContent = message;
    element.setAttribute("role", isError ? "alert" : "status");
  }

  function getCsrfHeaders() {
    const token = document.querySelector('meta[name="csrf-token"]')?.content;
    const headerName =
      document.querySelector('meta[name="csrf-header-name"]')?.content ||
      "x-csrf-token";

    if (!token) {
      throw new Error("Your security token is missing. Refresh the page and try again.");
    }

    return { "Content-Type": "application/json", [headerName]: token };
  }

  async function readAuthorizationResponse(response) {
    let payload;

    try {
      payload = await response.json();
    } catch {
      throw new Error("The server returned an invalid authorization response.");
    }

    if (!response.ok) {
      throw new Error(payload?.message || "The upload authorization could not be created.");
    }

    if (
      typeof payload?.nonce !== "string" ||
      typeof payload?.signedUrl !== "string"
    ) {
      throw new Error("The server returned an invalid upload authorization.");
    }

    return payload;
  }

  forms.forEach((form) => {
    const fileInput = form.querySelector("[data-regional-report-file-input]");
    const nonceInput = form.querySelector("[data-regional-report-upload-nonce]");
    const status = form.querySelector("[data-regional-report-upload-status]");
    const submitButton = form.querySelector('button[type="submit"], input[type="submit"]');
    const authorizationUrl = form.dataset.uploadAuthorizationUrl;

    let isSubmitting = false;

    if (!fileInput || !nonceInput || !status || !authorizationUrl) {
      console.error("Regional report direct-upload form is missing required elements.");
      return;
    }

    form.addEventListener("submit", async (event) => {
      if (isSubmitting) {
        event.preventDefault();
        return;
      }

      const file = fileInput.files?.[0];

      // Attachments are optional.
      if (!file) return;

      event.preventDefault();

      if (!/\.pdf$/i.test(file.name) || (file.type && file.type !== "application/pdf")) {
        showStatus(status, "Choose a valid PDF document.", true);
        return;
      }

      if (file.size === 0 || file.size > MAX_FILE_BYTES) {
        showStatus(status, "The PDF must be larger than 0 bytes and no larger than 10 MB.", true);
        return;
      }

      isSubmitting = true;

      const originalButtonText = submitButton
        ? (submitButton.tagName === "INPUT" ? submitButton.value : submitButton.textContent)
        : null;

      if (submitButton) {
        submitButton.disabled = true;
        if (submitButton.tagName === "INPUT") {
          submitButton.value = "Uploading...";
        } else {
          submitButton.textContent = "Uploading...";
        }
      }

      fileInput.disabled = true;

      try {
        showStatus(status, "Preparing secure PDF upload...");

        const authorizationResponse = await fetch(authorizationUrl, {
          method: "POST",
          credentials: "same-origin",
          headers: getCsrfHeaders(),
          body: JSON.stringify({
            originalName: file.name,
            fileSizeBytes: file.size,
            mimeType: file.type || "application/pdf",
          }),
        });

        const authorization = await readAuthorizationResponse(authorizationResponse);

        showStatus(status, "Uploading PDF to secure storage...");

        const uploadResponse = await fetch(authorization.signedUrl, {
          method: "PUT",
          headers: { "Content-Type": file.type || "application/pdf" },
          body: file,
        });

        if (!uploadResponse.ok) {
          throw new Error("The PDF upload failed. Please try again.");
        }

        nonceInput.value = authorization.nonce;
        showStatus(status, "Upload complete. Saving regional report...");
        form.submit();
      } catch (error) {
        console.error("Regional report direct upload failed:", error);

        showStatus(
          status,
          error instanceof Error ? error.message : "An unexpected upload error occurred.",
          true,
        );

        isSubmitting = false;
        fileInput.disabled = false;

        if (submitButton) {
          submitButton.disabled = false;
          if (submitButton.tagName === "INPUT") {
            submitButton.value = originalButtonText;
          } else {
            submitButton.textContent = originalButtonText;
          }
        }
      }
    });
  });
})();