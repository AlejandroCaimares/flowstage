# Variants and Make variations

1. Read the task and `flowstage.json`. Find the variant entry (such as `menu@2`) and its `variantOf` base. The screen keeps its seeded path. Use the exact variant number from the entry, since different screens on one iteration page can have different numbers.
2. Branch on `Flowstage.variant`. Keep the base branch identical to its existing rendering. Plain JS can set the content during render and subscribe if it needs to handle a live change.

   ```js
   function renderHeading() {
     heading.textContent = window.Flowstage?.variant === 2 ? 'Choose a coffee' : 'What are we brewing?';
   }
   renderHeading();
   window.Flowstage?.onVariant(renderHeading);
   ```

   In React, pass the bridge value to the component at startup, or subscribe in an effect if the variant can change without a new page load.

   ```jsx
   const [variant, setVariant] = useState(() => window.Flowstage?.variant ?? null);
   useEffect(() => window.Flowstage?.onVariant(setVariant), []);
   return <h1>{variant === 2 ? 'Choose a coffee' : 'What are we brewing?'}</h1>;
   ```

3. Keep the original `data-fs` targets used by any flows. Run `flowstage check`. Shoot the base before and after the edit with the same device, theme, and tweaks. Compare the PNGs. Shoot the variant with `flowstage shot '#/prototype?screen=menu%402&solo=auto'` and look at it. Play the flow with the corresponding **Iteration** selected. Report what changed and the screenshot paths in the task.

For a **Make variations** task (`context.kind: "variations"`), use the allocated IDs in the task and implement each version behind its assigned number. Follow the brief and its Keep options. The task includes the screen path and any available source hints. Run `flowstage check` and capture the base before and after with the same device, theme and tweaks. Use `flowstage diff` when available and report the percentage of changed pixels (under 0.1%). Otherwise compare the `flowstage shot` PNGs byte for byte and report the result. Capture and inspect each variant. In `flowstage task done`, include the measured base difference and screenshot paths. Give each variant its own line as `menu@2: <what changed>` so Canvas can show the summary on its card.
4. Review two variants in **Compare** from an iteration page or the screen’s **Compare versions** menu. Use Highlight to see the changed regions. For an `app.serve` project, run `flowstage diff menu <dir> --from <baseline-commit> --to working --out <scratch>/menu-diff` to check that the base still renders identically. Read `summary.json` for the measured percentage and look at `diff.png` when it changes. Include the baseline and the measured percentage in the task reply.
