(() => {
  "use strict";

  const form = document.querySelector("[data-avatar-direct-upload]");

  if (!form) {
    return;
  }

  const fileInput = form.querySelector('input[type="file"]');
  const nonceInput = form.querySelector("[data-avatar-upload-nonce]");
  const status = form.querySelector("[data-avatar-upload-status]");
  const submitButton = form.querySelector('button[type="submit"]');

  const csrfToken = document.querySelector(
    'meta[name="csrf-token"]',
  )?.content;

  const csrfHeaderName = document.querySelector(
    'meta[name="csrf-header-name"]',
  )?.content || "x-csrf-token";

  const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
  let isSubmitting = false;

  const ALLOWED_TYPES = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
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
      throw new Error("The server returned an invalid response. Please try again.");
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

    if (!fileInput || !nonceInput || !submitButton) {
      showStatus("The upload form is incomplete. Refresh the page and try again.", true);
      return;
    }

    if (!fileInput?.files?.length) {
      showStatus("Please choose a profile photo.", true);
      return;
    }

    const file = fileInput.files[0];

    if (!ALLOWED_TYPES.has(file.type)) {
      showStatus("Choose a JPEG, PNG or WebP image.", true);
      return;
    }

    if (file.size === 0 || file.size > MAX_AVATAR_BYTES) {
      showStatus("The photo must be larger than 0 bytes and no larger than 2 MB.", true);
      return;
    }

    if (!csrfToken) {
      showStatus("Your security token is unavailable. Refresh the page and try again.", true);
      return;
    }

    isSubmitting = true;
    submitButton.disabled = true;
    fileInput.disabled = true;

    try {
      showStatus("Preparing your photo upload...");

      const authorizationResponse = await fetch(
        "/dashboard/avatar/upload-authorization",
        {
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
        },
      );

      const authorization = await readJsonResponse(
        authorizationResponse,
      );

      if (
        typeof authorization.nonce !== "string" ||
        typeof authorization.signedUrl !== "string"
      ) {
        throw new Error("The server did not return a valid upload authorization.");
      }

      showStatus("Uploading your photo...");

      const uploadResponse = await fetch(authorization.signedUrl, {
        method: "PUT",
        headers: {
          "Content-Type": file.type,
        },
        body: file,
      });

      if (!uploadResponse.ok) {
        throw new Error(
          "Your photo could not be uploaded. Please try again.",
        );
      }

      showStatus("Photo uploaded. Saving your profile...");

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