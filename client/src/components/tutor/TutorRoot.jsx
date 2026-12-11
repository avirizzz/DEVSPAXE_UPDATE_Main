import { useEffect } from 'react';
import { useTutorState, takeRequests, getTutorApp, getTutorState } from '../../lib/tutor/bus';
import { runRequest } from '../../lib/tutor/controller';
import TutorPanel from './TutorPanel';
import TutorOverlay from './TutorOverlay';

// Mounted once by Dashboard. noteId / addToReview / canReview are optional: it falls back to the tutor's
// current note and the registered app's actions.
const appAddToReview = (id) => getTutorApp()?.actions?.addToReview?.(id);

export default function TutorRoot({ noteId, addToReview, canReview }) {
  const { requests, noteId: stateNoteId } = useTutorState();

  useEffect(() => {
    const reqs = takeRequests();
    reqs.forEach((r) => runRequest(r));
  }, [requests]);

  return (
    <>
      <TutorPanel
        noteId={noteId ?? stateNoteId ?? getTutorState().noteId}
        addToReview={addToReview ?? appAddToReview}
        canReview={canReview ?? !!getTutorApp()}
      />
      <TutorOverlay />
    </>
  );
}
