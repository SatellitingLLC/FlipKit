import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Field, Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";

const AnyField = Field as unknown as React.ComponentType<Record<string, unknown>>;
const AnyNotice = Notice as unknown as React.ComponentType<Record<string, unknown>>;

describe("form field accessibility", () => {
  it("links hint and error via aria-describedby and marks the control invalid", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        AnyField,
        {
          label: "Listing title",
          htmlFor: "title-field",
          hint: "Keep it concise.",
          error: "Title is required.",
        },
        React.createElement(Input, { value: "", onChange: () => {} }),
      ),
    );
    expect(html).toContain('for="title-field"');
    expect(html).toContain('id="title-field"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="title-field-error title-field-hint"');
    expect(html).toContain('id="title-field-error"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Title is required.");
    expect(html).toContain('id="title-field-hint"');
    expect(html).toContain("Keep it concise.");
  });

  it("generates an id when htmlFor is omitted", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        AnyField,
        { label: "Store name", hint: "Shown in Settings." },
        React.createElement(Input, { value: "", onChange: () => {} }),
      ),
    );
    expect(html).toMatch(/for="[^"]+"/);
    expect(html).toMatch(/aria-describedby="[^"]+-hint"/);
  });
});

describe("notice live-region semantics", () => {
  it("uses polite status for static warnings when requested", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        AnyNotice,
        { tone: "warning", role: "status" },
        "Static warning",
      ),
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
  });

  it("keeps dynamic error notices assertive alerts", () => {
    const html = renderToStaticMarkup(
      React.createElement(AnyNotice, { tone: "danger" }, "Dynamic error"),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-live="assertive"');
  });
});
