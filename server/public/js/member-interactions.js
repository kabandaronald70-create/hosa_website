document.addEventListener("DOMContentLoaded", () => {
  const panel = document.querySelector("[data-member-interactions]");
  if (!panel) return;

  const memberId = panel.dataset.memberId;
  const status = panel.querySelector("[data-interaction-status]");
  const buttons = [...panel.querySelectorAll("[data-member-action]")];

  const csrfToken =
    document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") || "";

  const countElements = {
    likes: panel.querySelector("[data-like-count]"),
    followers: panel.querySelector("[data-follower-count]"),
    following: panel.querySelector("[data-following-count]"),
    views: panel.querySelector("[data-profile-view-count]"),
  };

  let busy = false;

  function announce(message, isError = false) {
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
    countElements.likes.textContent = Number(summary.like_count || 0);
    countElements.followers.textContent = Number(summary.follower_count || 0);
    countElements.following.textContent = Number(summary.following_count || 0);
    countElements.views.textContent = Number(summary.profile_view_count || 0);

    const liked = summary.viewer_liked === true;
    const following = summary.viewer_following === true;

    const likeButton = panel.querySelector('[data-member-action="like"]');
    const followButton = panel.querySelector('[data-member-action="follow"]');

    if (likeButton) {
      likeButton.textContent = liked ? "Unlike" : "Like profile";
      likeButton.setAttribute("aria-pressed", String(liked));
    }

    if (followButton) {
      followButton.textContent = following ? "Unfollow" : "Follow";
      followButton.setAttribute("aria-pressed", String(following));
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

    const action = button.dataset.memberAction;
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