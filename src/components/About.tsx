import { Header } from "./Header";

// FAQs page (mode === "about", `#/about`). Home's fourth secondary card lands
// here — edit the copy below whenever; nothing else is wired to it.

const BUY_ME_A_COFFEE_URL = "https://buymeacoffee.com/beatzle";

interface AboutProps {
  onHome: () => void;
}

export function About({ onHome }: AboutProps) {
  return (
    <>
      <Header mode="about" onHome={onHome} />
      <main className="stage stage--about">
        {/* Cream panel so body copy sits off the dotted paper texture. */}
        <article className="about">
          <section className="about__section">
            <h2 className="about__heading">Why did you make this game?</h2>
            <p>
              I was inspired by the streamer Ludwig with his <em>**ahem**</em> beat
              offs with his friends. I wanted to do something similar with my
              friend group but learning the producing software was such a steep
              learning curve that I wanted to create a simpler way to do it. Making music is already so intimidating for people but I believe its an innate human ability akin to reading and writing. If you can count to ten, you have rhythm, and if you can tell your family's voices apart, you have pitch. Humans are good at recognizing patterns and music is no different. It
              was originally supposed to be just a multiplayer game, but the
              issue I foresaw was that I might be able to get people to play it
              once or twice, but that would be it. So I added the daily puzzle
              to try to retain more users. That made things…{" "}
              <em>much more challenging</em> because I am not a very good
              producer, and there was no way I was going to create a beat for
              every day until the end of time. The bulk of the work I spent on
              developing Beatzle was the generation of the daily puzzle beats.{" "}
              <em>And before you ask…</em>
            </p>
          </section>

          <section className="about__section">
            <h2 className="about__heading">Are these beats AI generated?</h2>
            <p>
              No. Well….No. It&apos;s very similar to Minecraft and how it
              generates Biomes. Each Biome has its own set of rules for what
              blocks to use and how to arrange them, but the granular elements
              are left to the generation algorithm. I did, however, use a
              Machine Learning model and pattern recognition to help me decide
              the best use of each instrument, which is under the umbrella of{" "}
              <em>&quot;Computational Thinking&quot;</em>. The kind of model
              that I used has been around since the 50s, so it&apos;s a far cry
              from ChatGPT cooking up these beats. First I made 100 beats myself and
              gave them to my friend to classify as{" "}
              <span className="about__rating about__rating--good">good</span>,{" "}
              <span className="about__rating about__rating--bad">bad</span>, or{" "}
              <span className="about__rating about__rating--meh">meh</span>. He
              did (very harshly) rate 15 good, around 60 bad and the rest meh. I
              then used this data to train the model to classify the best use of
              each instrument, updated the generation rules for each instrument,
              and then had the new algorithm generate 100 more beats, which I
              then rated and ran through the model again. The model would help me find patterns that worked, and patterns that didn't. I did this 22 times... which means I listened to and graded
              2200 beats, resulting in the procedurally generated beats you hear
              today. A lot of those beats were just noise, and I would question my sanity if something sounded good because when you just hear a noise over and over, it starts to lose meaning just like if you say window over and over again. 
            </p>
          </section>

          <section className="about__section">
            <h2 className="about__heading">Want to keep Beatzle ad free?</h2>
            <p>Help keep the server running and the beats coming!</p>
            <a
              className="btn about__tip"
              href={BUY_ME_A_COFFEE_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="brand__mark about__tip-mark" aria-hidden="true">
                <i />
                <i />
                <svg
                  className="brand__mark-tri"
                  viewBox="0 0 11 11"
                  aria-hidden="true"
                >
                  <polygon points="5.5,0.75 10.25,10.25 0.75,10.25" />
                </svg>
              </span>
              Buy me a coffee
            </a>
          </section>
        </article>
      </main>
    </>
  );
}
