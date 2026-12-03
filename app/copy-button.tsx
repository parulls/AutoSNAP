import { useEffect, useRef, useState } from "react";
import IconButton from "./icon-button";

export default function CopyButton({ text, label, size = "sm" }: { text: string; label: string; size?: "sm" | "md" }) {
  const [feedback, setFeedback] = useState("");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback("Tersalin");
    } catch {
      setFeedback("Pilih teks lalu salin secara manual.");
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setFeedback(""), 2500);
  }

  return (
    <div className="copy-control">
      <IconButton action={feedback === "Tersalin" ? "check" : "copy"} size={size} label={label} onClick={() => void copy()} />
      <span className="helper" role="status">{feedback}</span>
    </div>
  );
}
