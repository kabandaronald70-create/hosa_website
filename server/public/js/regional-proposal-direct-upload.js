(() => {
  "use strict";

  const MAX_FILE_SIZE = 10 * 1024 * 1024;
  const ALLOWED_TYPES = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
  ]);

  const EXTENSION_TYPES = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
  };

  document
    .querySelectorAll("[data-regional-proposal-direct-upload]")
    .forEach((form) => {
      const fileInput = form.querySelector(
        "[data-regional-proposal-file-input]",
      );
      const nonceInput = form.querySelector(
        "[data-regional-proposal-upload-nonce]",
      );
      const status = form.querySelector(
        "[data-regional-proposal-upload-status]",
      );
      const submitButton = form.querySelector('button[type="submit"]');

      if (!fileInput || !nonceInput || !status || !submitButton) {
        return;
      }

      let isSubmitting = false;

      function showStatus(message, isError = false) {
        status.textContent = message;
        status.setAttribute("role", isError ? "alert" : "status");
      }

      function getCsrfHeaders() {
        const token = document
          .querySelector('meta[name="csrf-token"]')
          ?.getAttribute("content");

        const headerName = document
          .querySelector('meta[name="csrf-header-name"]')
          ?.getAttribute("content");

        if (!token || !headerName) {
          throw new Error("Security token is missing. Refresh the page and try again.");
        }

        return { [headerName]: token };
      }

      async function readResponse(response) {
        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(
            data.message || data.error || "The upload request failed.",
          );
        }

        return data;
      }

      function getFileMimeType(file) {
        if (ALLOWED_TYPES.has(file.type)) {
          return file.type;
        }

        const extension = file.name.split(".").pop()?.toLowerCase();
        return EXTENSION_TYPES[extension] || "";
      }

      form.addEventListener("submit", async (event) => {
        const file = fileInput.files?.[0];

        if (!file) {
          return;
        }

        event.preventDefault();

        if (isSubmitting) {
          return;
        }

        if (file.size <= 0 || file.size > MAX_FILE_SIZE) {
          showStatus("Choose an image smaller than or equal to 10 MB.", true);
          return;
        }

        const mimeType = getFileMimeType(file);

        if (!ALLOWED_TYPES.has(mimeType)) {
          showStatus("Choose a JPEG, PNG, or WebP image.", true);
          return;
        }

        isSubmitting = true;
        submitButton.disabled = true;
        fileInput.disabled = true;

        try {
          showStatus("Preparing your image upload...");

          const authorizationResponse = await fetch(
            form.dataset.uploadAuthorizationUrl,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...getCsrfHeaders(),
              },
              body: JSON.stringify({
                originalName: file.name,
                fileSizeBytes: file.size,
                mimeType,
              }),
              credentials: "same-origin",
            },
          );

          const authorization = await readResponse(
            authorizationResponse,
          );

          if (!authorization.signedUrl || !authorization.nonce) {
            throw new Error("The server returned an invalid upload authorization.");
          }

          showStatus("Uploading your image...");

          const uploadResponse = await fetch(authorization.signedUrl, {
            method: "PUT",
            headers: {
              "Content-Type": mimeType,
            },
            body: file,
          });

          if (!uploadResponse.ok) {
            throw new Error("Image upload failed. Please try again.");
          }

          nonceInput.value = authorization.nonce;

          showStatus("Image uploaded. Submitting your proposal...");

          form.submit();
        } catch (error) {
          console.error("Regional proposal image upload failed:", error);
          showStatus(
            error.message || "Image upload failed. Please try again.",
            true,
          );

          isSubmitting = false;
          submitButton.disabled = false;
          fileInput.disabled = false;
        }
      });
    });
})();