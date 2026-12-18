(() => {
  "use strict";

  const forms = document.querySelectorAll("[data-project-direct-upload]");
  const MAX_FILE_BYTES = 10 * 1024 * 1024;

  const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
  const DOCUMENT_TYPES = new Set([
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ]);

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

  async function readJsonResponse(response) {
    let payload;

    try {
      payload = await response.json();
    } catch {
      throw new Error("The server returned an invalid response. Please try again.");
    }

    if (!response.ok || !payload?.ok) {
      throw new Error(payload?.message || "The upload request could not be completed.");
    }

    return payload;
  }

  forms.forEach((form) => {
    const fileInput = form.querySelector("[data-project-file-input]");
    const nonceInput = form.querySelector("[data-project-upload-nonce]");
    const status = form.querySelector("[data-project-upload-status]");
    const submitButton = form.querySelector('button[type="submit"], input[type="submit"]');
    const uploadType = form.dataset.uploadType;
    const authorizationUrl = form.dataset.uploadAuthorizationUrl;

    let isSubmitting = false;

    if (!fileInput || !nonceInput || !status || !authorizationUrl) {
      console.error("Project direct-upload form is missing required elements.");
      return;
    }

    form.addEventListener("submit", async (event) => {
      if (isSubmitting) {
        event.preventDefault();
        return;
      }

      const file = fileInput.files?.[0];

      // The project cover image is optional.
      if (!file && uploadType === "image") return;

      event.preventDefault();

      if (!file) {
        showStatus(status, "Please select a file to upload.", true);
        return;
      }

      const allowedTypes = uploadType === "image" ? IMAGE_TYPES : DOCUMENT_TYPES;

      if (!allowedTypes.has(file.type)) {
        showStatus(
          status,
          uploadType === "image"
            ? "Choose a JPEG, PNG, or WebP project image."
            : "Choose a PDF, DOC, or DOCX attachment.",
          true,
        );
        return;
      }

      if (file.size === 0 || file.size > MAX_FILE_BYTES) {
        showStatus(status, "The file must be larger than 0 bytes and no larger than 10 MB.", true);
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
        showStatus(status, "Preparing secure upload...");

        const authorizationResponse = await fetch(authorizationUrl, {
          method: "POST",
          credentials: "same-origin",
          headers: getCsrfHeaders(),
          body: JSON.stringify({
            originalName: file.name,
            fileSizeBytes: file.size,
            mimeType: file.type,
          }),
        });

        const authorization = await readJsonResponse(authorizationResponse);

        if (
          typeof authorization.nonce !== "string" ||
          typeof authorization.signedUrl !== "string"
        ) {
          throw new Error("The server did not return a valid upload authorization.");
        }

        showStatus(status, "Uploading file to secure storage...");

        const uploadResponse = await fetch(authorization.signedUrl, {
          method: "PUT",
          headers: { "Content-Type": file.type },
          body: file,
        });

        if (!uploadResponse.ok) {
          throw new Error("The file upload failed. Please try again.");
        }

        nonceInput.value = authorization.nonce;
        showStatus(status, "Upload complete. Saving project details...");
        form.submit();
      } catch (error) {
        console.error("Project direct upload failed:", error);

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