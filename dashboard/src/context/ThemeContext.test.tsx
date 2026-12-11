import { act, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ThemeProvider, useTheme } from "./ThemeContext";
import { LOCKED_PALETTE } from "../styles/themePalettes";

const captured: { theme?: ReturnType<typeof useTheme> } = {};

function Probe() {
  captured.theme = useTheme();
  return null;
}

describe("ThemeContext palette lock", () => {
  it("keeps the locked palette even when a stored palette differs", () => {
    localStorage.setItem(
      "theme",
      JSON.stringify({
        preference: "light",
        palette: "rose",
        customColor: "#4B74FA",
      }),
    );

    render(
      <MemoryRouter>
        <ThemeProvider>
          <Probe />
        </ThemeProvider>
      </MemoryRouter>,
    );

    expect(LOCKED_PALETTE).toBe("tech");
    expect(captured.theme?.palette).toBe("tech");

    act(() => {
      captured.theme?.setPalette("violet");
    });
    expect(captured.theme?.palette).toBe("tech");
  });
});
