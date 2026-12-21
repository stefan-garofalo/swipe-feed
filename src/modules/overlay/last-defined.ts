"use client";
// An overlay keeps showing what it was opened with while it animates closed: the last non-null value it was given.
import { useState } from "react";

export const useLastDefined = <A>(value: A | null): A | null => {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) {
    setLast(value);
  }
  return value ?? last;
};
