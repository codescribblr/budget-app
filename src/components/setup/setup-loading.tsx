import styles from "./setup.module.css";

/** The shape of a setup step while the saved answers load. Nothing here looks like a control. */
export function SetupBones() {
  return (
    <div className={`${styles.step} ${styles.bones}`} role="status" aria-busy="true">
      <span className="sr-only">Loading your setup…</span>
      <i style={{ height: 50, width: "72%" }} /><i style={{ height: 21, width: "88%" }} /><i style={{ height: 94 }} /><i style={{ height: 94 }} /><i style={{ height: 94 }} />
    </div>
  );
}
