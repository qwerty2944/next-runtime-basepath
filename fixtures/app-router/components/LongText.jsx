"use client";
export function LongText({ text }) {
  return <p data-testid="long" data-length={text.length}>{text}</p>;
}
