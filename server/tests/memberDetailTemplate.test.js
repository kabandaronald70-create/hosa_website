import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ejs from "ejs";

const templatePath = fileURLToPath(
  new URL("../src/views/public/member-detail.ejs", import.meta.url),
);

const template = readFileSync(templatePath, "utf8");

const approvedUser = {
  id: "viewer-user-456",
  status: "active",
  membership_approved_at: "2026-01-15T10:00:00.000Z",
};

const defaultInteractions = {
  like_count: 12,
  follower_count: 8,
  following_count: 5,
  profile_view_count: 31,
  viewer_liked: false,
  viewer_following: false,
};

function renderMemberDetail({
  currentUser = null,
  memberInteractions = defaultInteractions,
  canInteract = false,
} = {}) {
  return ejs.render(template, {
    member: {
      user_id: "mentor-user-123",
      first_name: "Sarah",
      other_name: "Grace",
      last_name: "Kato",
      display_name: "Sarah Kato",
      directory_year: 2025,
      mentor_opt_in: true,
      mentor_field: "Statistics",
      district: "Kassanda",
      country_code: "UG",
      account_email: null,
      phone: null,
      profession: "Statistician",
      organization: null,
      biography: "HOSA member.",
      avatar_path: null,
    },
    currentUser,
    memberInteractions,
    canInteract,
  });
}

describe("Member detail mentorship request visibility", () => {
  it("hides the request button from guests", () => {
    const html = renderMemberDetail();

    expect(html).not.toContain("Request Mentorship");
  });

  it("hides the request button from pending applicants", () => {
    const html = renderMemberDetail({
      currentUser: {
        status: "active",
        membership_approved_at: null,
      },
    });

    expect(html).not.toContain("Request Mentorship");
  });

  it("shows the request button to approved active members", () => {
    const html = renderMemberDetail({
      currentUser: approvedUser,
    });

    expect(html).toContain("Request Mentorship");
    expect(html).toContain(
      "/dashboard/mentorship/requests/new?mentor=mentor-user-123",
    );
  });

  it("hides the request button from suspended members", () => {
    const html = renderMemberDetail({
      currentUser: {
        status: "suspended",
        membership_approved_at: "2026-01-15T10:00:00.000Z",
      },
    });

    expect(html).not.toContain("Request Mentorship");
  });

  it("does not show the request button when the profile owner has not opted into mentorship", () => {
    const html = ejs.render(template, {
      member: {
        user_id: "mentor-user-123",
        first_name: "Sarah",
        last_name: "Kato",
        mentor_opt_in: false,
      },
      currentUser: approvedUser,
      memberInteractions: defaultInteractions,
      canInteract: false,
    });

    expect(html).not.toContain("Request Mentorship");
  });
});

describe("Member detail interaction panel", () => {
  it("renders the interaction summary counts", () => {
    const html = renderMemberDetail();

    expect(html).toContain('data-like-count>12</strong>');
    expect(html).toContain('data-follower-count>8</strong>');
    expect(html).toContain('data-following-count>5</strong>');
    expect(html).toContain('data-profile-view-count>31</strong>');
  });

  it("shows Like and Follow controls only when the controller permits interaction", () => {
    const html = renderMemberDetail({
      currentUser: approvedUser,
      canInteract: true,
    });

    expect(html).toContain('data-member-action="like"');
    expect(html).toContain('data-member-action="follow"');
    expect(html).toContain("Like profile");
    expect(html).toMatch(/>\s*Follow\s*<\/button>/);
  });

  it("renders the existing liked and following states", () => {
    const html = renderMemberDetail({
      currentUser: approvedUser,
      canInteract: true,
      memberInteractions: {
        ...defaultInteractions,
        viewer_liked: true,
        viewer_following: true,
      },
    });

    expect(html).toMatch(/>\s*Unlike\s*<\/button>/);
    expect(html).toMatch(/>\s*Unfollow\s*<\/button>/);
    expect(html).toContain('aria-pressed="true"');
  });

  it("does not show interaction controls to guests", () => {
    const html = renderMemberDetail();

    expect(html).not.toContain('data-member-action="like"');
    expect(html).not.toContain('data-member-action="follow"');
    expect(html).toContain('href="/login"');
  });

  it("does not show interaction controls when the controller denies interaction", () => {
    const html = renderMemberDetail({
      currentUser: approvedUser,
      canInteract: false,
    });

    expect(html).not.toContain('data-member-action="like"');
    expect(html).not.toContain('data-member-action="follow"');
  });

  it("defaults missing interaction counts to zero", () => {
    const html = renderMemberDetail({
      memberInteractions: {},
    });

    expect(html).toContain('data-like-count>0</strong>');
    expect(html).toContain('data-follower-count>0</strong>');
    expect(html).toContain('data-following-count>0</strong>');
    expect(html).toContain('data-profile-view-count>0</strong>');
  });
});
