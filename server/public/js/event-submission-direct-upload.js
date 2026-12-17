(() => {
  "use strict";

  const form = document.querySelector("form[data-direct-upload]");

  if (!form) {
    return;
  }

  const statusElement = form.querySelector("[data-upload-status]");
  const submitButton = form.querySelector('button[type="submit"]');

  const csrfToken =
    document.querySelector('meta[name="csrf-token"]')?.content || "";

  const csrfHeaderName =
    document.querySelector('meta[name="csrf-header-name"]')?.content ||
    "x-csrf-token";

  const csrfFieldName =
    document.querySelector('meta[name="csrf-field-name"]')?.content ||
    "_csrf";

  const posterInput = form.elements.namedItem("poster");
  const documentsInput = form.elements.namedItem("supporting_documents");

  const initialSubmissionId = form.dataset.submissionId || "";
  const remainingDocuments = Number(
    form.dataset.remainingDocuments || "0",
  );

  let isSubmitting = false;

  function setStatus(message) {
    if (statusElement) {
      statusElement.textContent = message;
    }
  }

  function setSubmitting(value) {
    isSubmitting = value;

    if (submitButton) {
      submitButton.disabled = value;
    }
  }

  async function readJson(response) {
    let payload = {};

    try {
      payload = await response.json();
    } catch {
      // The server may return an empty or non-JSON error response.
    }

    if (!response.ok) {
      throw new Error(
        payload.message ||
        payload.error ||
        `Request failed with status ${response.status}.`,
      );
    }

    return payload;
  }

  async function postJson(url, data) {
    const response = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        [csrfHeaderName]: csrfToken,
      },
      body: JSON.stringify(data),
    });

    return readJson(response);
  }

  function collectFields() {
    const data = new FormData(form);
    const fields = Object.fromEntries(data.entries());

    delete fields.poster;
    delete fields.supporting_documents;
    delete fields[csrfFieldName];

    return fields;
  }

  async function saveSubmission(fields) {
    const submissionId = initialSubmissionId;

    const url = submissionId
      ? `/dashboard/event-submissions/${encodeURIComponent(submissionId)}/direct`
      : "/dashboard/event-submissions/direct";

    const result = await postJson(url, fields);

    const savedId = result.submission?.id || submissionId;

    if (!savedId) {
      throw new Error("The server did not return the saved submission ID.");
    }

    return savedId;
  }

  async function uploadOneFile(submissionId, file, documentType, index, total) {
    setStatus(
      `Preparing file ${index} of ${total}: ${file.name}`,
    );

    const authorization = await postJson(
      `/dashboard/event-submissions/${encodeURIComponent(submissionId)}/uploads/sign`,
      {
        originalName: file.name,
        documentType,
        fileSizeBytes: file.size,
      },
    );

    if (!authorization.signedUrl || !authorization.manifest) {
      throw new Error("The server returned an incomplete upload authorization.");
    }

    setStatus(
      `Uploading file ${index} of ${total}: ${file.name}`,
    );

    const fileBuffer = await file.arrayBuffer();

    const uploadResponse = await fetch(authorization.signedUrl, {
      method: "PUT",
      headers: {
        "Content-Type": file.type || "application/octet-stream",
      },
      body: fileBuffer,
    });

    if (!uploadResponse.ok) {
      throw new Error(
        `Could not upload ${file.name}. Storage returned HTTP ${uploadResponse.status}.`,
      );
    }

    setStatus(
      `Verifying file ${index} of ${total}: ${file.name}`,
    );

    await postJson(
      `/dashboard/event-submissions/${encodeURIComponent(submissionId)}/uploads/complete`,
      {
        manifest: authorization.manifest,
      },
    );
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (isSubmitting) {
      return;
    }

    if (!form.reportValidity()) {
      return;
    }

    const poster = posterInput?.files?.[0] || null;
    const documents = Array.from(documentsInput?.files || []);

    if (documents.length > remainingDocuments) {
      setStatus(
        `You can add at most ${remainingDocuments} more supporting document(s).`,
      );
      return;
    }

    const files = [];

    if (poster) {
      files.push({
        file: poster,
        documentType: "poster",
      });
    }

    for (const file of documents) {
      files.push({
        file,
        documentType: "supporting_document",
      });
    }

    setSubmitting(true);

    let savedSubmissionId = initialSubmissionId;

    try {
      setStatus("Saving event details...");

      const fields = collectFields();

      savedSubmissionId = await saveSubmission(fields);

      for (let index = 0; index < files.length; index += 1) {
        const item = files[index];

        await uploadOneFile(
          savedSubmissionId,
          item.file,
          item.documentType,
          index + 1,
          files.length,
        );
      }

      setStatus("Event submission saved successfully.");

      window.location.assign(
        `/dashboard/event-submissions/${encodeURIComponent(savedSubmissionId)}`,
      );
    } catch (error) {
      console.error("Direct event submission upload failed:", error);

      if (savedSubmissionId) {
        setStatus(
          `${error.message} Your event draft has been saved. ` +
          "You can return to it and retry the upload.",
        );

        const existingLink = form.querySelector("[data-upload-retry-link]");

        if (!existingLink) {
          const link = document.createElement("a");

          link.dataset.uploadRetryLink = "";
          link.href =
            `/dashboard/event-submissions/${encodeURIComponent(savedSubmissionId)}`;

          link.textContent = "Return to your saved event draft";
          link.className = "btn btn--secondary";

          statusElement?.insertAdjacentElement("afterend", link);
        }
      } else {
        setStatus(error.message || "The event submission could not be saved.");
      }

      setSubmitting(false);
    }
  });
})();
