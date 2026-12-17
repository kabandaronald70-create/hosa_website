import { describe, expect, it } from "vitest";
import fs from "node:fs";
import ejs from "ejs";

const directoryTemplate = fs.readFileSync(
  new URL("../src/views/public/directory.ejs", import.meta.url),
  "utf8",
);

function renderDirectoryMember(canInteract) {
  return ejs.render(
    directoryTemplate,
    {
      members: [
        {
          user_id: "member-2",
          seed_ref: "member-seed",
          first_name: "Sarah",
          last_name: "Kato",
          display_name: "Sarah Kato",
          directory_year: 2020,
          avatar_path: null,
          canInteract,
          interactions: {
            like_count: 4,
            follower_count: 7,
            viewer_liked: false,
            viewer_following: false,
          },
        },
      ],
      pagination: { total: 1, pages: 1, page: 1 },
      filters: {
        q: "",
        year: "",
        region: "",
        district: "",
        profession: "",
        mentorOnly: false,
      },
      regions: [],
      districts: [],
      professions: [],
    },
  );
}

describe("Directory member card actions", () => {
  it("shows the profile link and compact like, follow, and message actions for eligible viewers", () => {
    const html = renderDirectoryMember(true);

    expect(html.match(/data-directory-action=/g)).toHaveLength(2);
    expect(html).toContain('data-directory-like-count>4</span>');
    expect(html).toContain('data-directory-follower-count>7</span>');
    expect(html).toContain('href="/messages/new/member-2"');
    expect(html).toContain('class="directory-member-card__view"');
    expect(html).toContain('href="/directory/member-seed"');
  });

  it("does not show interaction controls to viewers who cannot interact", () => {
    const html = renderDirectoryMember(false);

    expect(html).not.toContain("data-directory-action=");
    expect(html).not.toContain('href="/messages/new/member-2"');
    expect(html).toContain('class="directory-member-card__view"');
    expect(html).toContain('href="/directory/member-seed"');
  });

  it("labels an active follow action as Unfollow", () => {
    const html = ejs.render(directoryTemplate, {
      members: [
        {
          user_id: "member-2",
          seed_ref: "member-seed",
          first_name: "Sarah",
          last_name: "Kato",
          canInteract: true,
          interactions: {
            like_count: 4,
            follower_count: 7,
            viewer_liked: false,
            viewer_following: true,
          },
        },
      ],
      pagination: { total: 1, pages: 1, page: 1 },
      filters: {
        q: "",
        year: "",
        region: "",
        district: "",
        profession: "",
        mentorOnly: false,
      },
      regions: [],
      districts: [],
      professions: [],
    });

    expect(html).toMatch(/data-directory-follow-label>Unfollow<\/span>/);
  });
});
