import Image from "next/image";
import Reveal from "@/components/v2/ui/Reveal";
import LeadMagnetForm from "@/components/v2/ui/LeadMagnetForm";
import SectionHeader from "@/components/v2/sections/SectionHeader";
import ClosingCta from "@/components/v2/sections/ClosingCta";

export const metadata = {
  title: "The free 4C hair guide — Flourish Roots Hair",
  description:
    "Seven short chapters from our founder on moisture, detangling, shrinkage, protective styles, night care and products, plus a printable hair care tracker. Free, by email.",
};

/* The chapters of "The Ultimate 4C Hair Survival Guide" (the PDF we email), in
   its order. Every line below is something the PDF actually covers, so change
   this list when the PDF changes. No claim here about what the guide will do to
   anyone's hair — the voice guide rules out growth promises, which is why the
   PDF's "Growth Secrets That Work" is listed by what it contains. */
const CHAPTERS = [
  {
    title: "Moisture made easy",
    body: "Why 4C hair dries out so quickly, what to do daily and after every wash, and how to seal it in.",
  },
  {
    title: "The detangling blueprint",
    body: "Damp, conditioned, in sections, from the ends up. Written out so you can do it at home without losing half your hair to the comb.",
  },
  {
    title: "Shrinkage truths",
    body: "Why shrinkage is a good sign, and how to stretch your hair with twists, banding or African threading.",
  },
  {
    title: "Protective style rules",
    body: "How to prepare your hair, how to tell a style is too tight, and how many weeks to leave it in.",
  },
  {
    title: "Night-time routine",
    body: "What cotton does to 4C hair while you sleep, and what to do before bed instead.",
  },
  {
    title: "Product decoder",
    body: "Heavy ingredients to watch for on a label, when to trim, and why to stop product-hopping.",
  },
  {
    title: "Keeping your length",
    body: "The moisture routine again, because dryness is what breaks 4C hair, and a word on eating well.",
  },
];

export default function FreeGuidePage() {
  return (
    <main className="mx-auto flex max-w-[var(--v2-container)] flex-col gap-20 px-4 md:gap-28 md:px-8">
      {/* The form is the page, so it sits in the first screen rather than
          under a scroll — the reader who came here from an ad already knows
          what they want. */}
      <section
        aria-labelledby="free-guide-heading"
        className="v2-hero-bg v2-topband relative left-1/2 right-1/2 -mx-[50vw] w-screen px-4 pb-16 pt-14 md:px-8 md:pb-24 md:pt-20"
      >
        <div className="relative z-10 mx-auto grid max-w-[var(--v2-container)] items-center gap-10 lg:grid-cols-12 lg:gap-14">
          <div className="lg:col-span-6">
            <Reveal>
              <p className="type-eyebrow">Free · By email</p>
              <h1
                id="free-guide-heading"
                className="mt-6 max-w-[15ch] font-display text-[clamp(2.5rem,1.7rem+3.4vw,4.75rem)] uppercase leading-[0.94] text-ink"
              >
                Seven secrets for easier 4C hair
              </h1>
            </Reveal>

            <Reveal delay={100}>
              <p className="mt-7 max-w-[46ch] text-v2-body text-ink-soft md:text-[1.125rem] md:leading-[1.55]">
                The Ultimate 4C Hair Survival Guide, written by Mariam, our
                founder. Seven short chapters on looking after your hair at
                home, and a tracker you can print and fill in each week.
              </p>
            </Reveal>

            <Reveal delay={160}>
              <figure className="relative mt-10 hidden aspect-[16/10] overflow-hidden rounded-v2-3xl bg-cream-100 lg:block">
                <Image
                  src="/newsletter-large.webp"
                  alt="The Flourish Roots 4C hair guide"
                  fill
                  sizes="50vw"
                  className="object-cover"
                />
              </figure>
            </Reveal>
          </div>

          <Reveal delay={120} className="lg:col-span-5 lg:col-start-8">
            <div className="rounded-v2-4xl bg-sand p-7 md:p-10">
              <p className="type-eyebrow">Where should we send it?</p>
              <p className="mt-4 mb-7 max-w-[34ch] text-v2-body text-ink-soft">
                We&apos;ll email you a link to download it. It takes a couple
                of minutes, and it&apos;s free.
              </p>
              <LeadMagnetForm />
            </div>
          </Reveal>
        </div>
      </section>

      <section aria-labelledby="chapters-heading">
        <SectionHeader
          id="chapters-heading"
          eyebrow="What is in it"
          title="What is in the guide"
          lede="Seven chapters and a printable tracker. Short enough to read on a bus, specific enough to use on your next wash day."
        />

        <ol className="mt-12 grid gap-x-10 border-t border-ink/15 md:mt-16 md:grid-cols-2">
          {CHAPTERS.map(({ title, body }, i) => (
            <Reveal key={title} as="li" delay={i * 60}>
              <div className="flex gap-5 border-b border-ink/15 py-7 sm:gap-7">
                <span
                  aria-hidden="true"
                  className="type-eyebrow shrink-0 tabular-nums text-ash"
                >
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div>
                  <h3 className="max-w-[22ch] font-display text-v2-h3 uppercase leading-[1.1] text-ink">
                    {title}
                  </h3>
                  <p className="mt-2 max-w-[44ch] text-v2-body-sm leading-[1.55] text-ink-soft">
                    {body}
                  </p>
                </div>
              </div>
            </Reveal>
          ))}
        </ol>
      </section>

      <ClosingCta />
    </main>
  );
}
