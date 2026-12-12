// Temporary (rv-budget2): each test's steps of 0.3 s or more, with when each began. Deleted after the measurement.
export default class Steps {
  onTestEnd(test, result) {
    const lines = [`[steps] ${test.titlePath().slice(2).join(" › ")} ${result.duration} ms ${result.status}`];
    const start = result.startTime.getTime();
    const walk = (steps, depth) => {
      for (const step of steps) {
        if (step.duration >= 300) lines.push(`[steps] ${"  ".repeat(depth)}+${step.startTime.getTime() - start} ms ${step.duration} ms ${step.category} ${step.title.slice(0, 120)}${step.location ? ` :${step.location.line}` : ""}`);
        if (depth < 3) walk(step.steps ?? [], depth + 1);
      }
    };
    walk(result.steps, 1);
    console.log(lines.join("\n"));
  }
  printsToStdio() { return false; }
}
