(() => {
  "use strict";

  const form = document.querySelector("[data-document-direct-upload]");

  if (!form) {
    return;
  }

  const fileInput = form.querySelector("#document");
  const nonceInput = form.querySelector("[data-document-upload-nonce]");
  const status = form.querySelector("[data-document-upload-status]");
  const submitButton = form.querySelector('button[type="submit"]');

  const authorizationUrl = form.dataset.uploadAuthorizationUrl;

  const csrfToken = document.querySelector(
    'meta[name="csrf-token"]',
  )?.content;

  const csrfHeaderName = document.querySelector(
    'meta[name="csrf-header-name"]',
  )?.content || "x-csrf-token";

  const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
  let isSubmitting = false;

  const ALLOWED_TYPES = new Set([
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ]);

  function showStatus(message, isError = false) {
    if (!status) {
      return;
    }

    status.textContent = message;
    status.setAttribute("role", isError ? "alert" : "status");
  }

  async function readJsonResponse(response) {
    let payload;

    try {
      payload = await response.json();
    } catch {
      throw new Error(
        "The server returned an invalid response. Please try again.",
      );
    }

    if (!response.ok || !payload?.ok) {
      throw new Error(
        payload?.message || "The upload request could not be completed.",
      );
    }

    return payload;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (isSubmitting) {
      return;
    }

    if (
      !fileInput ||
      !nonceInput ||
      !submitButton ||
      !authorizationUrl
    ) {
      showStatus(
        "The upload form is incomplete. Refresh the page and try again.",
        true,
      );
      return;
    }

    if (!fileInput.files?.length) {
      showStatus("Please choose a document file.", true);
      return;
    }

    const file = fileInput.files[0];

    if (!ALLOWED_TYPES.has(file.type)) {
      showStatus("Choose a PDF, DOC or DOCX document.", true);
      return;
    }

    if (file.size === 0 || file.size > MAX_DOCUMENT_BYTES) {
      showStatus(
        "The document must be larger than 0 bytes and no larger than 10 MB.",
        true,
      );
      return;
    }

    if (!csrfToken) {
      showStatus(
        "Your security token is unavailable. Refresh the page and try again.",
        true,
      );
      return;
    }

    isSubmitting = true;
    submitButton.disabled = true;
    fileInput.disabled = true;

    try {
      showStatus("Preparing your document upload...");

      const authorizationResponse = await fetch(authorizationUrl, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          [csrfHeaderName]: csrfToken,
        },
        body: JSON.stringify({
          originalName: file.name,
          fileSizeBytes: file.size,
          mimeType: file.type,
        }),
      });

      const authorization = await readJsonResponse(
        authorizationResponse,
      );

      if (
        typeof authorization.nonce !== "string" ||
        typeof authorization.signedUrl !== "string"
      ) {
        throw new Error(
          "The server did not return a valid upload authorization.",
        );
      }

      showStatus("Uploading your document...");

      const uploadResponse = await fetch(authorization.signedUrl, {
        method: "PUT",
        headers: {
          "Content-Type": file.type,
        },
        body: file,
      });

      if (!uploadResponse.ok) {
        throw new Error(
          "Your document could not be uploaded. Please try again.",
        );
      }

      showStatus("Document uploaded. Saving document details...");

      nonceInput.value = authorization.nonce;
      form.submit();
    } catch (error) {
      showStatus(
        error instanceof Error
          ? error.message
          : "An unexpected upload error occurred.",
        true,
      );

      isSubmitting = false;
      submitButton.disabled = false;
      fileInput.disabled = false;
    }
  });
})();