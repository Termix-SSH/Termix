import React from "react";

/**
 * Whether this person may change things on the host. A host shared to connect
 * or view gets none of the buttons the server would refuse.
 */
export const CanChangeContext = React.createContext(true);

export const useCanChange = () => React.useContext(CanChangeContext);
