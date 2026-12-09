import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

/*
 * GentleMail's own ready templates (PRD 16, decision 7): something to start a campaign from, written in the
 * composer's formatting with variables. What they say is the author's to change; it's English, as written content is.
 * Their names and descriptions on screen are translated.
 */

export type ReadyTemplate = {
  id: string;
  name: MessageDescriptor;
  description: MessageDescriptor;
  subject: string;
  preview: string;
  html: string;
  buttonLabel: string;
  buttonUrl: string;
};

const p = (...lines: string[]) => lines.map((l) => (l ? `<p>${l}</p>` : "<p><br></p>")).join("");

export const READY_TEMPLATES: ReadyTemplate[] = [
  {
    id: "newsletter",
    name: msg({ id: "campaigns.template_newsletter", message: "Newsletter issue" }),
    description: msg({ id: "campaigns.template_newsletter_hint", message: "A greeting, a few stories and a sign-off." }),
    subject: "What's new this month",
    preview: "Three things we think you'll like.",
    html: p(
      'Hi {{first_name | "there"}},',
      "",
      "Here's what happened this month.",
      "",
      "<strong>First story.</strong> A sentence or two about it.",
      "<strong>Second story.</strong> A sentence or two about it.",
      "<strong>Third story.</strong> A sentence or two about it.",
      "",
      "Just reply to this email if you have a question: it comes straight to us.",
      "",
      "See you next month,",
      "The team",
    ),
    buttonLabel: "Read more",
    buttonUrl: "https://example.com/blog",
  },
  {
    id: "announcement",
    name: msg({ id: "campaigns.template_announcement", message: "Announcement" }),
    description: msg({ id: "campaigns.template_announcement_hint", message: "One piece of news, and where to see it." }),
    subject: "Introducing something new",
    preview: "It's here, and it's yours to try.",
    html: p(
      'Hi {{first_name | "there"}},',
      "",
      "Today we're launching something we've been working on for a while.",
      "",
      "Say in a sentence what it is, and in another why it matters to the people reading.",
      "",
      "Thanks for being with us,",
      "The team",
    ),
    buttonLabel: "See what's new",
    buttonUrl: "https://example.com/news",
  },
  {
    id: "invitation",
    name: msg({ id: "campaigns.template_invitation", message: "Invitation" }),
    description: msg({ id: "campaigns.template_invitation_hint", message: "An event: what, when, where, and a button to say yes." }),
    subject: "You're invited",
    preview: "Save the date: we'd love to see you there.",
    html: p(
      'Hi {{first_name | "there"}},',
      "",
      "We're getting together and we'd love you to come.",
      "",
      "<strong>When:</strong> the date and time",
      "<strong>Where:</strong> the place, or the link to join",
      "",
      "Reply to this email if you have a question.",
      "",
      "See you soon,",
      "The team",
    ),
    buttonLabel: "Save my seat",
    buttonUrl: "https://example.com/event",
  },
];

export const readyTemplate = (id: string) => READY_TEMPLATES.find((t) => t.id === id) ?? null;
