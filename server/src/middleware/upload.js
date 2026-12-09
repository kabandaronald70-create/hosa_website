import multer from "multer";

// Memory storage: the file never touches disk.
// We upload directly to Supabase Storage from memory.
const storage = multer.memoryStorage();

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

// Shared file filter for both avatars and logos
const fileFilter = (req, file, cb) => {
  if (!ALLOWED_MIMES.has(file.mimetype)) {
    const err = new Error("Only JPEG, PNG, or WebP images are allowed.");
    err.status = 400;
    err.code = "INVALID_FILE_TYPE";
    return cb(err);
  }
  cb(null, true);
};

// --- Avatar Setup ---
export const uploadAvatar = multer({
  storage,
  limits: { fileSize: MAX_AVATAR_BYTES, files: 1, fields: 10, parts: 11 },
  fileFilter,
}).single("avatar");

// --- Business Logo Setup (Now uses memory storage) ---
export const uploadLogo = multer({
  storage,
  limits: { fileSize: MAX_AVATAR_BYTES, files: 1 },
  fileFilter,
}).single("logo");

// --- Document Upload Setup (PDFs, Word Docs) ---
const ALLOWED_DOC_MIMES = new Set([
  "application/pdf",
  "application/msword", // .doc
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
]);

export const uploadDocument = multer({
  storage, // Using memory storage from earlier
  limits: { fileSize: 5 * 1024 * 1024, files: 1 }, // 5MB limit
  fileFilter(req, file, cb) {
    if (!ALLOWED_DOC_MIMES.has(file.mimetype)) {
      const err = new Error("Only PDF and Word documents are allowed.");
      err.status = 400;
      err.code = "INVALID_FILE_TYPE";
      return cb(err);
    }
    cb(null, true);
  },
}).single("document");

// --- Contribution Payment Proof Upload ---
export const MAX_CONTRIBUTION_PROOF_BYTES = 5 * 1024 * 1024;

export const uploadContributionProof = multer({
  storage,
  limits: {
    fileSize: MAX_CONTRIBUTION_PROOF_BYTES,
    files: 1,
    fields: 10,
    parts: 11,
  },
  fileFilter(req, file, cb) {
    if (!ALLOWED_MIMES.has(file.mimetype)) {
      const err = new Error(
        "Only JPEG, PNG, or WebP payment-slip images are allowed.",
      );
      err.status = 400;
      err.code = "INVALID_FILE_TYPE";
      return cb(err);
    }

    cb(null, true);
  },
}).single("payment_proof");

// --- Member Event Submission Files ---
// Files stay in memory and are uploaded directly to private Supabase Storage.
// Actual file contents must be verified by eventSubmissionFileService.
export const MAX_EVENT_POSTER_BYTES = 2 * 1024 * 1024;
export const MAX_EVENT_SUPPORTING_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const MAX_EVENT_SUPPORTING_DOCUMENTS = 3;

const EVENT_UPLOAD_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

const eventSubmissionUpload = multer({
  storage,
  limits: {
    fileSize: MAX_EVENT_SUPPORTING_DOCUMENT_BYTES,
    files: 4,
    fields: 30,
    parts: 34,
  },
  fileFilter(req, file, cb) {
    if (!EVENT_UPLOAD_MIMES.has(file.mimetype)) {
      const err = new Error(
        "Event files must be JPEG, PNG, WebP, PDF, DOC, or DOCX.",
      );
      err.status = 400;
      err.code = "INVALID_FILE_TYPE";
      return cb(err);
    }

    cb(null, true);
  },
});

export const uploadEventSubmissionFiles = eventSubmissionUpload.fields([
  { name: "poster", maxCount: 1 },
  { name: "supporting_documents", maxCount: MAX_EVENT_SUPPORTING_DOCUMENTS },
]);

export function validateEventSubmissionFileSizes(req, res, next) {
  const poster = req.files?.poster?.[0];

  if (poster && poster.size > MAX_EVENT_POSTER_BYTES) {
    const err = new Error("Event posters must be 2 MB or smaller.");
    err.status = 413;
    err.code = "POSTER_TOO_LARGE";
    return next(err);
  }

  const documents = req.files?.supporting_documents || [];

  if (documents.length > MAX_EVENT_SUPPORTING_DOCUMENTS) {
    const err = new Error(
      "A submission may include no more than three supporting documents.",
    );
    err.status = 400;
    err.code = "TOO_MANY_SUPPORTING_DOCUMENTS";
    return next(err);
  }

  if (
    documents.some(
      (file) => file.size > MAX_EVENT_SUPPORTING_DOCUMENT_BYTES,
    )
  ) {
    const err = new Error(
      "Each supporting document must be 5 MB or smaller.",
    );
    err.status = 413;
    err.code = "DOCUMENT_TOO_LARGE";
    return next(err);
  }

  return next();
}
