'use client';

import React, { useState } from 'react';
import { ThumbsUp, ThumbsDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useArticleFeedback } from './use-article-feedback';

interface WasThisHelpfulProps {
  articlePath: string;
}

export function WasThisHelpful({ articlePath }: WasThisHelpfulProps) {
  const { state, save, restart } = useArticleFeedback(articlePath);
  const [showTextarea, setShowTextarea] = useState(false);
  const [feedbackText, setFeedbackText] = useState('');
  const saving = state === 'saving';

  if (state === 'saved') {
    return (
      <div className="border rounded-lg p-6 text-center bg-muted/50" role="status">
        <p className="text-sm font-medium">Thank you for your feedback!</p>
        <p className="text-xs text-muted-foreground mt-1">
          We use your feedback to improve our documentation.
        </p>
      </div>
    );
  }

  return (
    <div className="border rounded-lg p-6">
      <p className="text-sm font-medium mb-4">Was this article helpful?</p>

      {showTextarea ? (
        <div className="space-y-3">
          <Textarea
            aria-label="What could we improve?"
            placeholder="What could we improve? (optional)"
            value={feedbackText}
            onChange={(e) => setFeedbackText(e.target.value)}
            disabled={saving}
            rows={3}
          />
          <div className="flex gap-2">
            <Button size="sm" disabled={saving} onClick={() => save(false, feedbackText)}>
              {saving ? 'Saving…' : 'Submit'}
            </Button>
            <Button size="sm" variant="outline" disabled={saving} onClick={() => save(false)}>
              Skip
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex gap-3">
          <Button variant="outline" size="sm" disabled={saving} onClick={() => save(true)} className="flex-1">
            <ThumbsUp className="h-4 w-4 mr-2" />
            {saving ? 'Saving…' : 'Yes'}
          </Button>
          <Button variant="outline" size="sm" disabled={saving} onClick={() => { restart(); setShowTextarea(true); }} className="flex-1">
            <ThumbsDown className="h-4 w-4 mr-2" />
            No
          </Button>
        </div>
      )}
      {state === 'failed' && (
        <p role="alert" className="text-sm text-destructive mt-3">That didn’t save. Please try again.</p>
      )}
    </div>
  );
}
