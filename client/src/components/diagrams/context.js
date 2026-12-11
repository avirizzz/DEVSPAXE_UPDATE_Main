import { createContext, useContext } from 'react';

// Read-only state for every diagram renderer: editable cells render as
// plain text and edit controls disappear, without each renderer having to
// thread a prop through every helper.
export const DiagramContext = createContext({ readOnly: false });

export const useDiagram = () => useContext(DiagramContext);
