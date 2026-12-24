import Image from 'next/image';

import styles from './tumbler-walkthrough.module.css';

const phases = [
  {
    id: 'glass-tumbler-gather', title: 'Gather & start', start: 1,
    steps: [
      {
        slug: 'gather', title: 'Take the first gather',
        caption: 'Turn the blowpipe in the furnace to collect molten glass on its tip.',
        alt: 'The angled blowpipe reaches a pool of molten glass inside an arched furnace.',
      },
      {
        slug: 'center-with-newspaper', title: 'Center with newspaper',
        caption: 'At the bench, turn the pipe and cradle the gather in wet, folded newspaper until it runs on center.',
        alt: 'A hand holds folded newspaper against the underside of the rotating gather. The pipe rests on bench rails.',
      },
      {
        slug: 'start-the-bubble', title: 'Start the bubble',
        caption: 'Blow gently through the pipe to put a small air pocket inside the gather.',
        alt: 'Cutaway: an arrow passes through the hollow blowpipe into a small cavity surrounded by a thick layer of glass.',
      },
      {
        slug: 'take-the-second-gather', title: 'Take the second gather',
        caption: 'Let the starter bubble firm up slightly, then turn it in the furnace to coat it with a fresh layer of molten glass.',
        alt: 'Cutaway: the small air cavity remains inside the first gather while a hatched, hotter layer wraps around it in the furnace.',
      },
    ],
  },
  {
    id: 'glass-tumbler-shape', title: 'Build the shape', start: 5,
    steps: [
      {
        slug: 'center-the-second-gather', title: 'Center the second gather',
        caption: 'Back at the bench, turn the pipe and use wet newspaper to center and smooth the new gather as needed.',
        alt: 'A hand holds a folded pad of wet newspaper under the larger second gather while the blowpipe turns on the bench rails.',
      },
      {
        slug: 'reheat', title: 'Reheat the glass',
        caption: 'Turn the larger gather in the glory hole to soften it again before blowing it out.',
        alt: 'A blowpipe holds the second gather in the glowing mouth of a reheating chamber.',
      },
      {
        slug: 'blow-out-the-cylinder', title: 'Blow out the cylinder',
        caption: 'Alternate blowing and shaping with wet newspaper as the bubble grows. Keep turning the pipe and reheat as needed.',
        alt: 'Cutaway: the larger air cavity is surrounded by thinner glass. A hand supports the outside with wet folded newspaper.',
      },
      {
        slug: 'cut-the-jack-line', title: 'Make the jack line',
        caption: 'Use the jacks to narrow the glass just beyond the blowpipe. The groove is where the piece will separate later.',
        alt: 'A hand grips the spring bow of the steel jacks. Their long blades straddle the groove next to the blowpipe.',
      },
    ],
  },
  {
    id: 'glass-tumbler-transfer', title: 'Prepare & transfer', start: 9,
    steps: [
      {
        slug: 'true-the-base', title: 'True the base',
        caption: 'Use the wet newspaper against the end of the turning cylinder to give the tumbler a flat base.',
        alt: 'A hand presses folded newspaper against the flat end of the turning cylinder.',
      },
      {
        slug: 'attach-the-punty', title: 'Attach the punty',
        caption: 'Attach a solid rod with a small bit of hot glass at the center of the base. The rod, called a punty, now supports the piece.',
        alt: 'The blowpipe supports the neck at left while a bit of hot glass joins the punty at right to the center of the base.',
      },
      {
        slug: 'separate-the-blowpipe', title: 'Separate the blowpipe',
        caption: 'With the base supported by the punty, break the glass at the jack line. The opening is now free to work.',
        alt: 'A gap separates the blowpipe from the newly exposed mouth. The punty supports the opposite side.',
      },
    ],
  },
  {
    id: 'glass-tumbler-finish', title: 'Finish & cool', start: 12,
    steps: [
      {
        slug: 'open-the-rim', title: 'Open and even the rim',
        caption: 'Reheat the mouth, then use the jacks to widen it and even the lip as the punty turns.',
        alt: 'The punty extends left from the base. The two tips of the jacks sit inside the mouth and ease the lip outward.',
      },
      {
        slug: 'knock-off-the-punty', title: 'Knock off the punty',
        caption: 'Support the finished tumbler and release it from the punty. It’s still hot and goes straight to the annealer.',
        alt: 'The punty lifts away from the base of the inverted tumbler, leaving a small punty mark.',
      },
      {
        slug: 'anneal', title: 'Anneal the tumbler',
        caption: 'Cool the tumbler gradually in an annealing kiln to relieve stress in the glass.',
        alt: 'The finished tumbler sits upright on a shelf inside an annealing kiln.',
      },
    ],
  },
];

function number(step: number) {
  return String(step).padStart(2, '0');
}

function range(start: number, length: number) {
  return `${number(start)}–${number(start + length - 1)}`;
}

export function TumblerWalkthrough() {
  return (
    <section className={styles.walkthrough} aria-labelledby="glass-tumbler-title">
      <header className={styles.intro}>
        <p className={styles.small}>From the studio</p>
        <h2 id="glass-tumbler-title">How a tumbler is blown</h2>
        <p>Two gathers of molten glass become a simple drinking glass, shaped with wet newspaper and jacks.</p>
      </header>
      <nav className={styles.nav} aria-label="Tumbler phases">
        {phases.map(({ id, title, start, steps }) => (
          <a href={`#${id}`} key={id}><span className={styles.small}>{range(start, steps.length)}</span> {title}</a>
        ))}
      </nav>
      <aside aria-labelledby="glass-tumbler-heat-title" className={styles.heatKey}>
        <div>
          <div className={styles.small} id="glass-tumbler-heat-title">Heat in the glass</div>
          <div className={styles.heatScale}>
            <span>Furnace<br />~1,100 °C</span>
            <span>Working<br />~700–1,000 °C</span>
            <span>Annealing<br />~500 °C</span>
          </div>
        </div>
        <p>Yellow marks the hottest glass. It darkens as it cools and brightens again when reheated. The temperatures are approximate; even glass that no longer glows can be very hot.</p>
      </aside>
      {phases.map(({ id, title, start, steps }) => (
        <section aria-labelledby={id} className={styles.phase} key={id}>
          <div className={styles.phaseHeading}>
            <h3 id={id}>{title}</h3>
            <span className={styles.small}>Steps {range(start, steps.length)}</span>
          </div>
          <ol className={steps.length === 4 ? `${styles.steps} ${styles.wide}` : styles.steps} start={start} role="list">
            {steps.map(({ slug, title, caption, alt }, index) => {
              const step = number(start + index);
              return (
                <li key={slug}>
                  <figure>
                    <Image className={styles.plate} src={`/glass/tumbler/${step}-${slug}.svg`} alt={alt} width={300} height={205} loading="lazy" unoptimized />
                    <figcaption>
                      <span aria-hidden="true">{step}</span>
                      <h4>{title}</h4>
                      <p>{caption}</p>
                    </figcaption>
                  </figure>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      <p className={styles.note}>This is a studio walkthrough, not a guide to working without supervision.</p>
    </section>
  );
}
