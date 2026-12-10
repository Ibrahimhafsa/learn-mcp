// Which Neon branch a db command runs against. Connection strings come from
// .env.migrate (git-ignored), loaded by `node --env-file=.env.migrate`. This
// file only reads them from the environment; it never prints one.
//
//   dev     the step-05-dev branch: experiment here freely
//   step05  the step-05 branch that gets graded: needs --allow-step05, so a
//           typo or a copied command cannot change it by accident
const VARIABLES: Record<string, string> = { dev: "OWNER_URL_DEV", step05: "OWNER_URL_STEP05" };

export function ownerTarget(args: string[]): { name: string; url: string; rest: string[] } {
  const name = args[0] ?? "";
  const variable = VARIABLES[name];
  if (!variable) throw new Error(`First argument must be 'dev' or 'step05', got '${name}'.`);
  if (name === "step05" && !args.includes("--allow-step05")) {
    throw new Error("The step-05 branch is the graded one. Add --allow-step05 if you really mean it.");
  }
  const url = process.env[variable];
  if (!url) throw new Error(`${variable} is not set. Add it to .env.migrate (see .env.migrate in the README).`);
  return { name, url, rest: args.slice(1).filter((a) => a !== "--allow-step05") };
}
