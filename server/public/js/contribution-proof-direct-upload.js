(() => {
  "use strict";

  const forms = document.querySelectorAll("[data-contribution-direct-upload]");
  const MAX_FILE_BYTES = 5 * 1024 * 1024;

  const ALLOWED_TYPES = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
  };

  function showStatus(element, message, isError = false) {
    element.textContent = message;
    element.setAttribute("role", isError ? "alert" : "status");
  }

  function getFileMimeType(file) {
    const extension = file.name.split(".").pop()?.toLowerCase();
    const expectedType = ALLOWED_TYPES[extension];

    if (!expectedType) {
      throw new Error("Choose a JPEG, PNG or WebP image.");
    }

    if (file.type && file.type !== expectedType) {
      throw new Error("The selected file type does not match its filename.");
    }

    return expectedType;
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
      throw new Error(
        payload?.message || "The upload authorization could not be created.",
      );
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
    const fileInput = form.querySelector("[data-contribution-file-input]");
    const nonceInput = form.querySelector("[data-contribution-upload-nonce]");
    const status = form.querySelector("[data-contribution-upload-status]");
    const submitButton = form.querySelector("[data-contribution-submit]");
    const authorizationUrl = form.dataset.uploadAuthorizationUrl;

    let isSubmitting = false;

    if (!fileInput || !nonceInput || !status || !submitButton || !authorizationUrl) {
      console.error("Contribution direct-upload form is missing required elements.");
      return;
    }

    form.addEventListener("submit", async (event) => {
      if (isSubmitting) {
        event.preventDefault();
        return;
      }

      const file = fileInput.files?.[0];

      // The required file input is validated by the browser.
      if (!file) return;

      event.preventDefault();

      let mimeType;

      try {
        mimeType = getFileMimeType(file);
      } catch (error) {
        showStatus(status, error.message, true);
        return;
      }

      if (file.size === 0 || file.size > MAX_FILE_BYTES) {
        showStatus(
          status,
          "The image must be larger than 0 bytes and no larger than 5 MB.",
          true,
        );
        return;
      }

      isSubmitting = true;

      const originalButtonText = submitButton.textContent;

      submitButton.disabled = true;
      submitButton.textContent = "Uploading...";
      fileInput.disabled = true;

      try {
        showStatus(status, "Preparing secure payment-proof upload...");

        const authorizationResponse = await fetch(authorizationUrl, {
          method: "POST",
          credentials: "same-origin",
          headers: getCsrfHeaders(),
          body: JSON.stringify({
            originalName: file.name,
            fileSizeBytes: file.size,
            mimeType,
          }),
        });

        const authorization =
          await readAuthorizationResponse(authorizationResponse);

        showStatus(status, "Uploading payment proof to private storage...");

        const uploadResponse = await fetch(authorization.signedUrl, {
          method: "PUT",
          headers: { "Content-Type": mimeType },
          body: file,
        });

        if (!uploadResponse.ok) {
          throw new Error("The payment-proof upload failed. Please try again.");
        }

        nonceInput.value = authorization.nonce;

        showStatus(status, "Upload complete. Submitting your contribution...");

        form.submit();
      } catch (error) {
        console.error("Contribution proof direct upload failed:", error);

        showStatus(
          status,
          error instanceof Error
            ? error.message
            : "An unexpected upload error occurred.",
          true,
        );

        isSubmitting = false;
        fileInput.disabled = false;
        submitButton.disabled = false;
        submitButton.textContent = originalButtonText;
      }
    });
  });
})();