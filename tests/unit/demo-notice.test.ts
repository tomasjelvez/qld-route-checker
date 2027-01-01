import { describe, expect, it } from "vitest";
import { DEMO_NOTICE } from "@/components/DemoNotice.tsx";

describe("demo notice", () => {
  it("uses the exact required wording", () => {
    expect(DEMO_NOTICE).toBe(
      "Demo only. Not for real navigation. Always follow road signs, permits and NHVR requirements.",
    );
  });
});
