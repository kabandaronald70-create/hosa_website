document.addEventListener("DOMContentLoaded", () => {
  const cards = document.querySelectorAll("[data-directory-interactions]");

  if (!cards.length) return;

  const csrfToken =
    document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") || "";

  cards.forEach((card) => {
    const memberId = card.dataset.memberId;
    const buttons = [...card.querySelectorAll("[data-directory-action]")];
    const status = card.querySelector("[data-directory-interaction-status]");

    const likeCount = card.querySelector("[data-directory-like-count]");
    const followerCount = card.querySelector("[data-directory-follower-count]");
    const likeLabel = card.querySelector("[data-directory-like-label]");
    const followLabel = card.querySelector("[data-directory-follow-label]");

    let busy = false;

    function announce(message, isError = false) {
      if (!status) return;

      status.textContent = message;
      status.dataset.state = isError ? "error" : "success";
    }

    function setBusy(value) {
      busy = value;

      buttons.forEach((button) => {
        button.disabled = value;
        button.setAttribute("aria-busy", String(value));
      });
    }

    function updateSummary(summary) {
      if (likeCount) {
        likeCount.textContent = Number(summary.like_count ?? 0);
      }

      if (followerCount) {
        followerCount.textContent = Number(summary.follower_count ?? 0);
      }

      const liked = summary.viewer_liked === true;
      const following = summary.viewer_following === true;

      const likeButton = card.querySelector('[data-directory-action="like"]');
      const followButton = card.querySelector('[data-directory-action="follow"]');

      if (likeButton) {
        likeButton.setAttribute("aria-pressed", String(liked));

        if (likeLabel) {
          likeLabel.textContent = liked ? "Unlike" : "Like";
        }
      }

      if (followButton) {
        followButton.setAttribute("aria-pressed", String(following));

        if (followLabel) {
          followLabel.textContent = following ? "Following" : "Follow";
        }
      }
    }

    async function refreshSummary() {
      const response = await fetch(
        `/api/members/${encodeURIComponent(memberId)}/interactions`,
        {
          credentials: "same-origin",
          headers: { Accept: "application/json" },
        },
      );

      const payload = await response.json().catch(() => ({}));

      if (!response.ok || !payload.ok || !payload.interactions) {
        throw new Error(payload.error || "Could not refresh member activity.");
      }

      updateSummary(payload.interactions);
    }

    async function handleAction(button) {
      if (busy) return;

      const action = button.dataset.directoryAction;
      const isActive = button.getAttribute("aria-pressed") === "true";
      const method = isActive ? "DELETE" : "POST";

      setBusy(true);
      announce("");

      try {
        const response = await fetch(
          `/api/members/${encodeURIComponent(memberId)}/${action}`,
          {
            method,
            credentials: "same-origin",
            headers: {
              Accept: "application/json",
              "x-csrf-token": csrfToken,
            },
          },
        );

        const payload = await response.json().catch(() => ({}));

        if (!response.ok || !payload.ok) {
          throw new Error(payload.error || "Your action could not be completed.");
        }

        await refreshSummary();

        announce(
          action === "like"
            ? (payload.liked ? "You liked this profile." : "Like removed.")
            : (payload.following
                ? "You are now following this member."
                : "You unfollowed this member."),
        );
      } catch (error) {
        announce(
          error.message || "Something went wrong. Please try again.",
          true,
        );
      } finally {
        setBusy(false);
      }
    }

    buttons.forEach((button) => {
      button.addEventListener("click", () => handleAction(button));
    });
  });
});
