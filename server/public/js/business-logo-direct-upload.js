(() => {
  "use strict";

  const form = document.querySelector("[data-business-direct-upload]");

  if (!form) return;

  const fileInput = form.querySelector("[data-business-logo-input]");
  const nonceInput = form.querySelector("[data-business-upload-nonce]");
  const status = form.querySelector("[data-business-upload-status]");
  const submitButton = form.querySelector('button[type="submit"], input[type="submit"]');

  if (!fileInput || !nonceInput || !status) {
    console.error("Business direct-upload form is missing required elements.");
    return;
  }

  const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
  const maxFileSize = 2 * 1024 * 1024;

  function setStatus(message) {
    status.textContent = message;
  }

  function getCsrfHeaders() {
    const token = document.querySelector('meta[name="csrf-token"]')?.content;
    const headerName =
      document.querySelector('meta[name="csrf-header-name"]')?.content ||
      "x-csrf-token";

    if (!token) {
      throw new Error("Your security token is missing. Refresh the page and try again.");
    }

    return {
      "Content-Type": "application/json",
      [headerName]: token,
    };
  }

  let isSubmitting = false;

  form.addEventListener("submit", async (event) => {
    if (isSubmitting) {
      event.preventDefault();
      return;
    }

    const file = fileInput.files?.[0];

    // No replacement logo: submit normally and retain the existing logo.
    if (!file) return;

    event.preventDefault();

    if (!allowedTypes.has(file.type)) {
      setStatus("Choose a JPEG, PNG, or WebP image.");
      return;
    }

    if (file.size === 0 || file.size > maxFileSize) {
      setStatus("The logo must be greater than 0 bytes and no larger than 2 MB.");
      return;
    }

    isSubmitting = true;

    const originalButtonText = submitButton
      ? (submitButton.tagName === "INPUT" ? submitButton.value : submitButton.textContent)
      : null;

    if (submitButton) {
      submitButton.disabled = true;
      if (submitButton.tagName === "INPUT") {
        submitButton.value = "Uploading logo...";
      } else {
        submitButton.textContent = "Uploading logo...";
      }
    }

    fileInput.disabled = true;
    setStatus("Preparing secure logo upload...");

    try {
      const authorizationUrl = form.dataset.uploadAuthorizationUrl;

      if (!authorizationUrl) {
        throw new Error("The upload authorization endpoint is missing.");
      }

      const authorizationResponse = await fetch(authorizationUrl, {
        method: "POST",
        credentials: "same-origin",
        headers: getCsrfHeaders(),
        body: JSON.stringify({
          originalName: file.name,
          mimeType: file.type,
          fileSizeBytes: file.size,
        }),
      });

      const authorization = await authorizationResponse.json();

      if (
        !authorizationResponse.ok ||
        !authorization?.nonce ||
        !authorization?.signedUrl
      ) {
        throw new Error(
          authorization?.message || "Could not authorize the logo upload."
        );
      }

      setStatus("Uploading logo...");

      const uploadResponse = await fetch(authorization.signedUrl, {
        method: "PUT",
        headers: {
          "Content-Type": file.type,
        },
        body: file,
      });

      if (!uploadResponse.ok) {
        throw new Error("The logo upload failed. Please try again.");
      }

      nonceInput.value = authorization.nonce;
      setStatus("Logo uploaded. Saving business details...");

      form.submit();
    } catch (error) {
      console.error("Business logo direct upload failed:", error);
      setStatus(error.message || "Logo upload failed. Please try again.");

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
})();