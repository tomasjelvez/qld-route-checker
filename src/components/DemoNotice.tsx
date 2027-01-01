import { DEMO_NOTICE } from "@/domain/wording.ts";

export { DEMO_NOTICE };

export function DemoNotice() {
  return (
    <p role="note" className="demo-notice">
      <span aria-hidden="true">⚠</span> {DEMO_NOTICE}
    </p>
  );
}
