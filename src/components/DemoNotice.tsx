export const DEMO_NOTICE =
  "Demo only. Not for real navigation. Always follow road signs, permits and NHVR requirements.";

export function DemoNotice() {
  return (
    <p role="note" className="demo-notice">
      <span aria-hidden="true">⚠</span> {DEMO_NOTICE}
    </p>
  );
}
