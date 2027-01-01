"use client";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { FeedbackForm, useFeedback } from "./feedback-form";

const kinds = [
  ["suggestion", "Suggestion"],
  ["problem", "Something didn’t work"],
  ["missing", "A tool I’m missing"],
  ["positive", "Something I like"],
] as const;

export function FeedbackDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const pathname = usePathname();
  const feedback = useFeedback(pathname, "suggestion");
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!feedback.sending) onOpenChange(value);
      }}
    >
      <DialogContent className="new-look">
        <DialogHeader>
          <DialogTitle>Help shape the new look</DialogTitle>
          <DialogDescription>
            What’s working, and what could be better? We include this page and which budget you’re in, without attaching balances or transactions.
          </DialogDescription>
        </DialogHeader>
        <FeedbackForm
          feedback={feedback}
          kinds={kinds}
          kindLabel="Feedback type"
          label="Your feedback"
          placeholder="I was trying to…"
          note={`Page: ${pathname}. Please leave account numbers and other sensitive details out of your message.`}
          submit="Send feedback"
          onSent={() => { toast.success("Thank you. Your feedback was saved."); onOpenChange(false); }}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
