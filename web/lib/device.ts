/** A user agent in words. It is what the browser claims, nothing more. */
export function device(agent = "") {
  const find = (list: [string, RegExp][]) => list.find(([, re]) => re.test(agent))?.[0];
  // Order matters: Edge also says Chrome, Chrome also says Safari, iPhone also says Mac OS.
  const browser = find([["Edge", /Edg/], ["Opera", /OPR/], ["Firefox", /Firefox|FxiOS/], ["Chrome", /Chrome|CriOS/], ["Safari", /Safari/], ["curl", /^curl\//]]);
  const system = find([["iPhone", /iPhone/], ["iPad", /iPad/], ["Android", /Android/], ["Windows", /Windows/], ["macOS", /Mac OS X/], ["Linux", /Linux/]]);
  return { name: [browser, system].filter(Boolean).join(" on ") || "Unknown device", phone: /iPhone|Android.*Mobile/.test(agent) };
}
