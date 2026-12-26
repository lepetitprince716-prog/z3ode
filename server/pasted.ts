/** Words that reach Claude Code through a terminal are recorded inside a tag for pasted text. */
export const unwrapped = (text: string) => /^<pasted_content id="(\w+)">\n([\s\S]*)\n<\/pasted_content id="\1">$/.exec(text.trim())?.[2] ?? text
