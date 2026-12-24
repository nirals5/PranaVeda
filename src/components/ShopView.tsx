import React, { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  ChevronLeft,
  ChevronRight,
  Expand,
  ExternalLink,
  Minus,
  Plus,
  Play,
  ShoppingBag,
  X,
} from "lucide-react";
import type {
  PublicProduct,
  PublicShop,
  PublicVariant,
  PublicVideo,
  WebShop,
} from "../../api/_lib/shop";
import { photosFor, videosFor } from "../../db/shop/photoChoice";
import type { CartApi } from "../hooks/useCart";
import { cartCount, checkCart, MAX_QUANTITY } from "../lib/cart";
import { productPage, trackVisit } from "../lib/visits";

// The Shop tab (KAN-40): PranaVeda's own products from /api/shop, as cards
// that open in a pop-up over the grid (KAN-77). Until any product is live, the embedded skido2.com
// store (KAN-37) is shown instead; KAN-41 removes it.

const SHOP_URL = "https://skido2.com/";

export function formatPrice(cents: number): string {
  const dollars = cents / 100;
  return `$${dollars.toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

// Cards use the 600px copy the seed makes next to each photo (KAN-48):
// shop/leo-1.webp → shop/leo-1-600.webp. A photo added without one falls
// back to the full size.
const cardPhoto = (url: string) => url.replace(/\.webp$/, "-600.webp");

function Photo({
  url,
  alt,
  className,
}: {
  url: string;
  alt: string;
  className: string;
}) {
  const [src, setSrc] = useState(cardPhoto(url));
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      className={className}
      onError={() => src !== url && setSrc(url)}
    />
  );
}

// A product video (KAN-76) sits in the open card's strip like a photo:
// muted, inline and looping, with controls, never autoplaying.
function Video({
  video,
  className,
}: {
  video: PublicVideo;
  className: string;
}) {
  return (
    <video
      src={video.url}
      poster={video.poster}
      aria-label={video.alt}
      muted
      playsInline
      loop
      controls
      preload="metadata"
      className={className}
    />
  );
}

function PriceLine({ product }: { product: PublicProduct }) {
  const prices = product.variants.map((v) => v.priceCents);
  if (!prices.length) return null;
  const low = Math.min(...prices);
  if (Math.max(...prices) !== low)
    return (
      <span className="text-[15px] font-sans font-semibold text-[#2D3436]">
        From {formatPrice(low)}
      </span>
    );
  const compareAt = product.variants[0].compareAtCents;
  return (
    <span className="flex items-baseline gap-2">
      <span className="text-[15px] font-sans font-semibold text-[#2D3436]">
        {formatPrice(low)}
      </span>
      {compareAt && (
        <s className="text-[13px] font-sans text-stone-400">
          {formatPrice(compareAt)}
        </s>
      )}
    </span>
  );
}

function StockNote({ stock }: { stock: PublicProduct["stock"] }) {
  if (stock === "out")
    return (
      <span className="inline-block py-0.5 px-2 rounded-full text-[10.5px] font-mono uppercase tracking-wider font-bold bg-stone-100 text-stone-500">
        Out of stock
      </span>
    );
  if (stock === "low")
    return (
      <span className="inline-block py-0.5 px-2 rounded-full text-[10.5px] font-mono uppercase tracking-wider font-bold bg-[#FBEDE9] text-[#7E4F41]">
        Only a few left
      </span>
    );
  return null;
}

// KAN-68: Christmas reservations. Reserve opens this form in place of the
// button: a stated intent to buy at the shown price, paid and delivered by
// arrangement over email. The server prices it; only the SKU is sent.
const MAX_RESERVE = 10;
const reserveProblem: Record<string, string> = {
  sold_out:
    "Sorry, that has just been reserved by someone else. Try a smaller quantity or another option.",
  unknown: "Sorry, that item is no longer in the shop.",
  reservations_closed: "Sorry, reservations have closed.",
  invalid_reservation: "Please check your name and email address.",
  rate_limited: "Too many tries just now. Please wait a minute and try again.",
};

function ReserveForm({
  product,
  variant,
  onReserved,
  onSoldOut,
}: {
  product: PublicProduct;
  variant: PublicVariant;
  onReserved: (r: Reserved) => void;
  onSoldOut: (message: string) => void;
}) {
  const [quantity, setQuantity] = useState(1);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [intent, setIntent] = useState(false);
  const [website, setWebsite] = useState(""); // never shown; only bots fill it
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const item = `${product.name}${variant.option ? ` (${variant.option})` : ""} × ${quantity}`;
  const ready = intent && name.trim() !== "" && email.trim() !== "" && !busy;
  const field =
    "w-full py-2 px-3 rounded-xl border border-stone-200 bg-white/80 text-[14px] font-sans text-[#2D3436] focus:outline-2 focus:outline-[#8A79A5]";
  const label =
    "block text-xs text-stone-500 uppercase font-mono tracking-wider font-bold mb-1";

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch("/api/shop/reserve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: variant.sku,
          quantity,
          name: name.trim(),
          email: email.trim(),
          note: note.trim(),
          intent,
          website,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        reservation?: Reserved;
        error?: string;
      };
      if (res.ok && body.reservation)
        return onReserved({ ...body.reservation, email: email.trim() });
      if (body.error === "sold_out") onSoldOut(reserveProblem.sold_out);
      setProblem(
        reserveProblem[body.error ?? ""] ??
          "Your reservation couldn’t be sent just now. Please try again in a moment.",
      );
    } catch {
      setProblem(
        "Your reservation couldn’t be sent just now. Please try again in a moment.",
      );
    }
    setBusy(false);
  };

  return (
    <form
      onSubmit={send}
      aria-label={`Reserve ${product.name}`}
      className="max-w-xl space-y-4 p-4 sm:p-5 rounded-2xl bg-[#F5F3EF]/80 border border-white/80"
    >
      <div className="flex items-center gap-3">
        <span className={label + " mb-0"}>Quantity</span>
        <button
          type="button"
          onClick={() => setQuantity(Math.max(1, quantity - 1))}
          disabled={quantity <= 1}
          aria-label="One fewer"
          className="w-8 h-8 rounded-full border border-stone-200 bg-white/80 flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span
          className="w-6 text-center text-[15px] font-sans"
          aria-live="polite"
        >
          {quantity}
        </span>
        <button
          type="button"
          onClick={() => setQuantity(Math.min(MAX_RESERVE, quantity + 1))}
          disabled={quantity >= MAX_RESERVE}
          aria-label="One more"
          className="w-8 h-8 rounded-full border border-stone-200 bg-white/80 flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="block">
          <span className={label}>Your name</span>
          <input
            className={field}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            maxLength={100}
            required
          />
        </label>
        <label className="block">
          <span className={label}>Email</span>
          <input
            className={field}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            maxLength={254}
            required
          />
        </label>
      </div>
      <label className="block">
        <span className={label}>Gift note (optional)</span>
        <textarea
          className={field + " min-h-16"}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          placeholder="Anything we should know, like gift wrapping"
        />
      </label>
      <label
        aria-hidden="true"
        className="absolute -left-[9999px] w-px h-px overflow-hidden"
      >
        Website
        <input
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </label>
      <p className="text-[13.5px] font-sans text-stone-700 leading-relaxed">
        <strong>Reserve to buy.</strong> By reserving, you’re telling us you
        intend to buy {item} at{" "}
        <strong>{formatPrice(variant.priceCents * quantity)}</strong>. We’ll
        hold it for you and email you within 1 business day to arrange payment
        and delivery. You won’t be charged now. If you change your mind, just
        reply to our email.
      </p>
      <label className="flex items-start gap-2.5 text-[14px] font-sans text-[#2D3436] cursor-pointer">
        <input
          type="checkbox"
          checked={intent}
          onChange={(e) => setIntent(e.target.checked)}
          className="mt-1 w-4 h-4 accent-[#71608E]"
        />
        <span>I intend to buy this item at this price</span>
      </label>
      {problem && (
        <p
          role="alert"
          className="text-[13.5px] font-sans font-semibold text-[#7E4F41]"
        >
          {problem}
        </p>
      )}
      <button
        type="submit"
        disabled={!ready}
        className="py-2.5 px-6 rounded-full bg-[#71608E] text-white text-[14px] font-sans font-semibold shadow-sm hover:bg-[#8A79A5] transition-colors cursor-pointer disabled:cursor-not-allowed disabled:bg-stone-300"
      >
        {busy ? "Reserving…" : "Reserve to buy"}
      </button>
    </form>
  );
}

interface Reserved {
  number: string;
  productName: string;
  option: string | null;
  quantity: number;
  totalCents: number;
  email?: string;
}

function ReservedNote({ r }: { r: Reserved }) {
  return (
    <div
      className="max-w-xl space-y-1.5 p-4 sm:p-5 rounded-2xl bg-[#EEF4EC] border border-white/80"
      aria-live="polite"
    >
      <p className="text-[17px] font-serif text-[#2D3436]">
        Thank you. Reservation {r.number} is held for you.
      </p>
      <p className="text-[14px] font-sans text-stone-700">
        {r.productName}
        {r.option ? ` (${r.option})` : ""} × {r.quantity},{" "}
        {formatPrice(r.totalCents)}
      </p>
      <p className="text-[13.5px] font-sans text-stone-600">
        We’ll email you{r.email ? ` at ${r.email}` : ""} within 1 business day
        to arrange payment and delivery. Keep the reservation number for any
        questions.
      </p>
    </div>
  );
}

interface DetailProps {
  product: PublicProduct;
  onClose: () => void;
  onAddToCart?: (product: PublicProduct, variant: PublicVariant) => void;
  // KAN-68: Reserve in place of Add to cart; off after the last day.
  // KAN-70: both callbacks re-read the list, so stock is current.
  reserve?: {
    open: boolean;
    onReserved: (r: Reserved) => void;
    onSoldOut: () => void;
  };
}

// KAN-77: one product in the grid. Every tile is the same shape: a square
// photo, a name of up to two lines (room is kept for two), the price, and one
// line kept for the stock note, so tiles line up and never move.
function ProductTile({
  product,
  onOpen,
}: {
  product: PublicProduct;
  onOpen: () => void;
}) {
  const [first] = product.images;
  return (
    <button
      onClick={onOpen}
      data-product={product.id}
      aria-haspopup="dialog"
      className="group h-full flex flex-col text-left bg-white/60 backdrop-blur-lg border border-white/80 rounded-[24px] shadow-[0_12px_32px_rgba(138,121,165,0.12)] overflow-hidden cursor-pointer transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-[0_18px_40px_rgba(138,121,165,0.2)] motion-reduce:transition-none motion-reduce:hover:translate-y-0 focus-visible:outline-2 focus-visible:outline-[#8A79A5]"
    >
      {/* The name comes first in the markup, so screen readers announce the
          product before its photo; the photo is moved to the top visually. */}
      <span className="flex flex-col gap-1.5 p-4 flex-1">
        <span className="font-serif text-[#2D3436] text-[15px] sm:text-[16px] leading-[22px] line-clamp-2 min-h-[44px]">
          {product.name}
        </span>
        <PriceLine product={product} />
        <span className="block h-[22px]">
          <StockNote stock={product.stock} />
        </span>
      </span>
      <span className="block relative order-first aspect-square overflow-hidden bg-[#F5F3EF]">
        {first ? (
          <Photo
            url={first.url}
            alt={first.alt}
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : (
          <span
            className="absolute inset-0 flex items-center justify-center text-stone-300"
            aria-hidden="true"
          >
            <ShoppingBag className="w-10 h-10" />
          </span>
        )}
      </span>
    </button>
  );
}

// The round close button on the product pop-up and the photo viewer: a white
// circle with a soft shadow, so it shows on light and dark photos alike.
const ROUND_BUTTON =
  "flex items-center justify-center w-11 h-11 rounded-full bg-white/95 text-[#2D3436] border border-stone-900/10 shadow-[0_2px_10px_rgba(0,0,0,0.3)] cursor-pointer hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8A79A5]";

// KAN-80: the row of thumbnails under the large photo scrolls sideways when
// there are more than fit. A round arrow at an end, over a soft fade, shows
// there are more that way; it hides once that end is reached. A tap moves the
// row by most of its width; swiping and trackpads still work.
function ThumbStrip({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ before: false, after: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const before = el.scrollLeft > 1;
    const after = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setMore((m) => (m.before === before && m.after === after ? m : { before, after }));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    resize?.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      resize?.disconnect();
    };
  }, [measure]);
  const move = (direction: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const by = Math.round(el.clientWidth * 0.8) * direction;
    if (typeof el.scrollBy === "function") el.scrollBy({ left: by, behavior: "smooth" });
    else el.scrollLeft += by;
  };
  const arrow = (direction: 1 | -1) => (
    <div
      className={`absolute inset-y-0 ${direction === 1 ? "right-0 justify-end bg-gradient-to-l" : "left-0 justify-start bg-gradient-to-r"} from-[#F3EEE6] via-[#F3EEE6]/85 to-transparent w-14 flex items-center pointer-events-none`}
    >
      <button
        type="button"
        onClick={() => move(direction)}
        aria-label={direction === 1 ? "More photos" : "Earlier photos"}
        className="pointer-events-auto flex items-center justify-center w-8 h-8 rounded-full bg-white text-[#2D3436] border border-stone-900/10 shadow-[0_2px_8px_rgba(0,0,0,0.22)] cursor-pointer hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8A79A5]"
      >
        {direction === 1 ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
      </button>
    </div>
  );
  return (
    <div className="relative">
      <div
        ref={ref}
        className="flex gap-2 overflow-x-auto p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        role="group"
        aria-label="Photos"
      >
        {children}
      </div>
      {more.before && arrow(-1)}
      {more.after && arrow(1)}
    </div>
  );
}

type Media =
  | { kind: "photo"; url: string; alt: string }
  | { kind: "video"; video: PublicVideo };

// Photos in order with each video at its place among them (KAN-76).
function mediaOf(
  photos: PublicProduct["images"],
  videos: PublicVideo[] = [],
): Media[] {
  const list: Media[] = [];
  photos.forEach((p, n) => {
    videos
      .filter((v) => v.at === n)
      .forEach((video) => list.push({ kind: "video", video }));
    list.push({ kind: "photo", url: p.url, alt: p.alt });
  });
  videos
    .filter((v) => v.at >= photos.length)
    .forEach((video) => list.push({ kind: "video", video }));
  return list;
}

// KAN-77: tap a photo to see it large, in a rounded window over a dark
// backdrop. Arrows, the arrow keys or a swipe move between photos; the [X],
// Esc or a tap on the backdrop close it.
function PhotoViewer({
  photos,
  start,
  onClose,
}: {
  photos: { url: string; alt: string }[];
  start: number;
  onClose: () => void;
}) {
  const [at, setAt] = useState(start);
  const n = photos.length;
  const step = useCallback((by: number) => setAt((i) => (i + by + n) % n), [n]);
  const closeRef = useRef<HTMLButtonElement>(null);
  const swipeFrom = useRef<number | null>(null);
  useEffect(() => closeRef.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowRight") step(1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [step]);
  const photo = photos[at];
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-8 bg-[rgba(18,18,20,0.8)]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Photo viewer"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => (swipeFrom.current = e.clientX)}
        onPointerUp={(e) => {
          const from = swipeFrom.current;
          swipeFrom.current = null;
          if (from !== null && n > 1 && Math.abs(e.clientX - from) > 50)
            step(e.clientX < from ? 1 : -1);
        }}
        className="relative w-full max-w-5xl h-[min(86vh,880px)] rounded-[28px] overflow-hidden bg-[#1E1E20] shadow-[0_30px_90px_rgba(0,0,0,0.5)]"
      >
        <img
          src={photo.url}
          alt={photo.alt}
          draggable={false}
          className="absolute inset-0 w-full h-full object-contain select-none [touch-action:pan-y_pinch-zoom]"
        />
        <button
          ref={closeRef}
          onClick={onClose}
          aria-label="Close photo"
          className={`absolute top-3.5 right-3.5 ${ROUND_BUTTON}`}
        >
          <X className="w-5 h-5" strokeWidth={2.4} aria-hidden="true" />
        </button>
        {n > 1 && (
          <>
            <button
              onClick={() => step(-1)}
              aria-label="Previous photo"
              className={`absolute left-3.5 top-1/2 -translate-y-1/2 ${ROUND_BUTTON}`}
            >
              <ChevronLeft
                className="w-5 h-5"
                strokeWidth={2.4}
                aria-hidden="true"
              />
            </button>
            <button
              onClick={() => step(1)}
              aria-label="Next photo"
              className={`absolute right-3.5 top-1/2 -translate-y-1/2 ${ROUND_BUTTON}`}
            >
              <ChevronRight
                className="w-5 h-5"
                strokeWidth={2.4}
                aria-hidden="true"
              />
            </button>
            <span
              aria-live="polite"
              className="absolute left-1/2 bottom-4 -translate-x-1/2 py-1.5 px-3.5 rounded-full bg-white/95 shadow-[0_2px_10px_rgba(0,0,0,0.3)] text-[13px] font-sans font-semibold text-[#2D3436]"
            >
              {at + 1} of {n}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

// KAN-77: an opened product, in a rounded pop-up over the grid (full screen
// on a phone) instead of in place, so the grid never moves. The [X], Esc, the
// back button or a tap outside close it. It's part of the page, not a new
// window, so pop-up blockers don't affect it.
function ProductDialog({
  product,
  onClose,
  onAddToCart,
  reserve,
}: DetailProps) {
  const hasOptions =
    product.variants.length > 1 || !!product.variants[0]?.option;
  // KAN-78: start on the first option in stock (the Variants tab's row
  // order), like the Android app; nothing if every option is sold out.
  const [chosen, setChosen] = useState<string | null>(
    () => product.variants.find((v) => v.stock !== "out")?.sku ?? null,
  );
  const variant = hasOptions
    ? product.variants.find((v) => v.sku === chosen)
    : product.variants[0];
  const canAdd = !!variant && variant.stock !== "out";
  // KAN-73, KAN-81: the photos and videos follow the chosen color.
  const photos = photosFor(product.images, variant?.option);
  const media = mediaOf(
    photos,
    videosFor(product.videos, product.images, photos, variant?.option),
  );
  const [shown, setShown] = useState(0);
  const [viewing, setViewing] = useState<number | null>(null);
  const [reserving, setReserving] = useState(false);
  const [reserved, setReserved] = useState<Reserved | null>(null);
  // Kept here so it stays on screen when the form closes because the item sold out.
  const [soldOut, setSoldOut] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => closeRef.current?.focus(), []);
  // A new color starts its photos from the first.
  useEffect(() => setShown(0), [variant?.option]);
  // Esc closes the photo viewer first, then the product.
  const viewingRef = useRef(viewing);
  viewingRef.current = viewing;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (viewingRef.current !== null) setViewing(null);
      else onClose();
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  const current = media[Math.min(shown, media.length - 1)];
  const photoIndex = (m: Media) =>
    m.kind === "photo" ? photos.findIndex((p) => p.url === m.url) : -1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center p-2.5 sm:p-8 bg-[rgba(45,52,54,0.42)] backdrop-blur-[6px]"
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`product-${product.id}`}
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.2 }}
        onClick={(e) => e.stopPropagation()}
        className="relative flex w-full max-w-5xl overflow-hidden bg-[#FFFDF9] rounded-[28px] shadow-[0_30px_80px_rgba(45,52,54,0.28)]"
      >
        {/* Outside the scrolling part, so the [X] stays in reach on a phone. */}
        <button
          ref={closeRef}
          onClick={onClose}
          aria-label="Close"
          className={`absolute top-3.5 right-3.5 z-10 ${ROUND_BUTTON}`}
        >
          <X className="w-5 h-5" strokeWidth={2.4} aria-hidden="true" />
        </button>
        <div className="grid w-full sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] overflow-y-auto sm:overflow-hidden max-h-[calc(100dvh-20px)] sm:max-h-[calc(100vh-64px)]">
          <div className="flex flex-col gap-2.5 p-3.5 bg-[#F3EEE6] min-w-0">
            <div className="relative aspect-square rounded-[20px] overflow-hidden bg-[#EAE3D8]">
              {!current ? (
                <span
                  className="absolute inset-0 flex items-center justify-center text-stone-300"
                  aria-hidden="true"
                >
                  <ShoppingBag className="w-14 h-14" />
                </span>
              ) : current.kind === "video" ? (
                <Video
                  video={current.video}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : (
                <button
                  onClick={() => setViewing(photoIndex(current))}
                  aria-label={`Enlarge photo: ${current.alt}`}
                  className="absolute inset-0 cursor-zoom-in"
                >
                  <img
                    src={current.url}
                    alt={current.alt}
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute left-3 bottom-3 inline-flex items-center gap-1.5 py-1.5 px-3 rounded-full bg-white/95 shadow-[0_2px_8px_rgba(0,0,0,0.18)] text-[12.5px] font-sans font-semibold text-[#2D3436]"
                  >
                    <Expand className="w-3.5 h-3.5" strokeWidth={2.2} /> Tap to
                    enlarge
                  </span>
                </button>
              )}
            </div>
            {media.length > 1 && (
              <ThumbStrip>
                {media.map((m, i) => (
                  <button
                    key={m.kind === "photo" ? m.url : m.video.url}
                    onClick={() => setShown(i)}
                    aria-label={
                      m.kind === "photo"
                        ? `Show photo ${i + 1} of ${media.length}`
                        : `Show video: ${m.video.alt}`
                    }
                    aria-current={i === shown}
                    className={`relative flex-shrink-0 w-16 h-16 rounded-xl overflow-hidden border-2 bg-[#EAE3D8] cursor-pointer ${i === shown ? "border-[#71608E]" : "border-transparent"}`}
                  >
                    <Photo
                      url={m.kind === "photo" ? m.url : m.video.poster}
                      alt=""
                      className="w-full h-full object-cover"
                    />
                    {m.kind === "video" && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-0 flex items-center justify-center"
                      >
                        <span className="w-7 h-7 rounded-full bg-white/90 flex items-center justify-center">
                          <Play
                            className="w-3.5 h-3.5 text-[#2D3436]"
                            fill="currentColor"
                          />
                        </span>
                      </span>
                    )}
                  </button>
                ))}
              </ThumbStrip>
            )}
          </div>

          <div className="flex flex-col gap-4 p-6 sm:p-7 sm:overflow-y-auto min-w-0">
            <div className="space-y-2 pr-12">
              <h2
                id={`product-${product.id}`}
                className="font-serif text-[22px] sm:text-[26px] leading-tight text-[#2D3436]"
              >
                {product.name}
              </h2>
              {hasOptions && variant ? (
                <p className="text-[17px] font-sans font-semibold text-[#2D3436]">
                  {formatPrice(variant.priceCents)}
                  {variant.compareAtCents && (
                    <s className="ml-2 text-[13px] font-normal text-stone-400">
                      {formatPrice(variant.compareAtCents)}
                    </s>
                  )}
                </p>
              ) : (
                <PriceLine product={product} />
              )}
              <StockNote stock={product.stock} />
            </div>

            {hasOptions && (
              <div className="space-y-2">
                <span className="block text-xs text-stone-500 uppercase font-mono tracking-wider font-bold">
                  Choose
                </span>
                <div className="flex flex-wrap gap-2">
                  {product.variants.map((v) => (
                    <button
                      key={v.sku}
                      onClick={() => setChosen(v.sku)}
                      disabled={v.stock === "out"}
                      aria-pressed={chosen === v.sku}
                      className={`min-h-11 py-2 px-4 rounded-full text-[14px] font-sans border transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 disabled:line-through ${
                        chosen === v.sku
                          ? "bg-[#8A79A5] border-[#8A79A5] text-white"
                          : "bg-white/70 border-stone-200 text-stone-700 hover:border-[#8A79A5]"
                      }`}
                    >
                      {v.option ?? v.sku}
                      {v.stock === "out" ? " (sold out)" : ""}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {reserve &&
              (reserved ? (
                <ReservedNote r={reserved} />
              ) : reserving && variant && canAdd && reserve.open ? (
                <ReserveForm
                  key={variant.sku}
                  product={product}
                  variant={variant}
                  onReserved={(r) => {
                    setReserved(r);
                    reserve.onReserved(r);
                  }}
                  onSoldOut={(message) => {
                    setSoldOut(message);
                    reserve.onSoldOut();
                  }}
                />
              ) : (
                <div className="space-y-2">
                  <button
                    onClick={() => setReserving(true)}
                    disabled={!canAdd || !reserve.open}
                    className="min-h-11 py-2.5 px-6 rounded-full bg-[#71608E] text-white text-[14px] font-sans font-semibold shadow-sm hover:bg-[#8A79A5] transition-colors cursor-pointer disabled:cursor-not-allowed disabled:bg-stone-300"
                  >
                    Reserve
                  </button>
                  {soldOut && (
                    <p
                      role="alert"
                      className="text-[13.5px] font-sans font-semibold text-[#7E4F41]"
                    >
                      {soldOut}
                    </p>
                  )}
                  {!reserve.open && (
                    <p className="text-[12.5px] font-sans text-stone-500">
                      Reservations have closed.
                    </p>
                  )}
                </div>
              ))}

            {!reserve && onAddToCart && (
              <button
                onClick={() => variant && onAddToCart(product, variant)}
                disabled={!canAdd}
                className="self-start min-h-11 py-2.5 px-6 rounded-full bg-[#71608E] text-white text-[14px] font-sans font-semibold shadow-sm hover:bg-[#8A79A5] transition-colors cursor-pointer disabled:cursor-not-allowed disabled:bg-stone-300"
              >
                Add to cart
              </button>
            )}

            {/* KAN-73: choices and the button come first, the description after. */}
            {product.description && (
              <p className="text-[14.5px] text-stone-700 font-sans leading-relaxed whitespace-pre-line">
                {product.description}
              </p>
            )}
          </div>
        </div>
      </motion.div>
      {viewing !== null && viewing >= 0 && (
        <PhotoViewer
          photos={photos}
          start={viewing}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}

// The shop's policies (KAN-55): plain pages, like /privacy.
function PolicyLinks() {
  const link = "underline underline-offset-2 hover:text-[#71608E]";
  return (
    <p className="text-[12px] font-sans text-stone-500">
      <a href="/terms-of-sale" className={link}>
        Terms of sale
      </a>
      <span aria-hidden="true"> · </span>
      <a href="/shipping-returns" className={link}>
        Shipping &amp; returns
      </a>
    </p>
  );
}

// The cart (KAN-49), opened in place at the top of the Shop tab. Prices and
// stock are checked against what the shop sells now. Checkout is KAN-50.
interface CartPanelProps {
  cart: CartApi;
  shop: PublicShop;
  onQuantity: (sku: string, name: string, q: number) => void;
  onRemove: (sku: string, name: string) => void;
  onCheckout: () => void;
  busy: boolean;
  problem: string | null;
}

function CartPanel({
  cart,
  shop,
  onQuantity,
  onRemove,
  onCheckout,
  busy,
  problem,
}: CartPanelProps) {
  const check = checkCart(cart.lines, shop);
  return (
    <section
      aria-label="Your cart"
      className="bg-white/70 backdrop-blur-lg border border-white/80 rounded-[24px] shadow-[0_12px_32px_rgba(138,121,165,0.12)] p-4 sm:p-6 space-y-4"
    >
      <h2 className="text-xl font-serif text-[#2D3436]">Your cart</h2>
      {check.lines.length === 0 && (
        <p className="text-[14px] text-stone-500 font-sans">
          Your cart is empty.
        </p>
      )}
      {check.lines.length > 0 && (
        <ul className="divide-y divide-stone-200/60">
          {check.lines.map((line) => {
            const blocked =
              line.problem === "sold_out" || line.problem === "gone";
            return (
              <li key={line.sku} className="flex gap-3 py-3 items-start">
                <span className="w-16 h-16 flex-shrink-0 rounded-xl overflow-hidden bg-[#F5F3EF] relative">
                  {line.photo && (
                    <img
                      src={line.photo.url.replace(/\.webp$/, "-600.webp")}
                      alt=""
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                  )}
                </span>
                <span className="flex-1 min-w-0 space-y-1">
                  <span
                    className={`block text-[15px] font-serif leading-snug ${blocked ? "text-stone-400" : "text-[#2D3436]"}`}
                  >
                    {line.name}
                  </span>
                  {line.option && (
                    <span className="block text-[12.5px] font-sans text-stone-500">
                      {line.option}
                    </span>
                  )}
                  {line.problem === "sold_out" && (
                    <span className="block text-[12.5px] font-sans font-semibold text-[#7E4F41]">
                      Sold out. Remove it to check out.
                    </span>
                  )}
                  {line.problem === "gone" && (
                    <span className="block text-[12.5px] font-sans font-semibold text-[#7E4F41]">
                      No longer in the shop. Remove it to check out.
                    </span>
                  )}
                  {line.problem === "price_changed" &&
                    line.priceWasCents !== undefined && (
                      <span className="block text-[12.5px] font-sans text-[#7E4F41]">
                        Price changed from {formatPrice(line.priceWasCents)}
                      </span>
                    )}
                  <span className="flex items-center gap-2 pt-1">
                    <button
                      onClick={() =>
                        onQuantity(line.sku, line.name, line.quantity - 1)
                      }
                      disabled={line.quantity <= 1 || blocked}
                      aria-label={`One fewer ${line.name}`}
                      className="w-7 h-7 rounded-full border border-stone-200 bg-white/80 flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span
                      className="w-6 text-center text-[14px] font-sans"
                      aria-label={`Quantity ${line.quantity}`}
                    >
                      {line.quantity}
                    </span>
                    <button
                      onClick={() =>
                        onQuantity(line.sku, line.name, line.quantity + 1)
                      }
                      disabled={line.quantity >= MAX_QUANTITY || blocked}
                      aria-label={`One more ${line.name}`}
                      className="w-7 h-7 rounded-full border border-stone-200 bg-white/80 flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </span>
                </span>
                <span className="flex flex-col items-end gap-2">
                  <span className="text-[14px] font-sans font-semibold text-[#2D3436]">
                    {blocked
                      ? ""
                      : formatPrice(line.priceCents * line.quantity)}
                  </span>
                  <button
                    onClick={() => onRemove(line.sku, line.name)}
                    aria-label={`Remove ${line.name}`}
                    className="text-stone-400 hover:text-[#7E4F41] cursor-pointer p-1"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {check.lines.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-stone-200/60">
          <p className="text-[15px] font-sans text-[#2D3436]">
            <span className="text-stone-500 mr-2">Subtotal</span>
            <span className="font-semibold">
              {formatPrice(check.subtotalCents)}
            </span>
          </p>
          <button
            onClick={onCheckout}
            disabled={!check.canCheckout || busy}
            className="py-2.5 px-6 rounded-full bg-[#71608E] text-white text-[14px] font-sans font-semibold shadow-sm hover:bg-[#8A79A5] transition-colors cursor-pointer disabled:bg-stone-300 disabled:cursor-not-allowed"
          >
            {busy ? "Opening checkout…" : "Checkout"}
          </button>
        </div>
      )}
      {problem && (
        <p
          role="alert"
          className="text-[13.5px] font-sans font-semibold text-[#7E4F41]"
        >
          {problem}
        </p>
      )}
      {check.lines.length > 0 && (
        <p className="text-[12px] font-sans text-stone-500">
          Payment is on Stripe's secure page. Shipping is added there.
        </p>
      )}
      <PolicyLinks />
    </section>
  );
}

// After paying, Stripe sends the buyer back with ?shop_order=<session>. The
// order exists once Stripe has told the server (the webhook), usually within
// seconds, so this asks until it does.
const CONFIRM_TRIES = 15;

function OrderConfirmation({
  session,
  everyMs,
  onConfirmed,
}: {
  session: string;
  everyMs: number;
  onConfirmed: () => void;
}) {
  const [order, setOrder] = useState<{
    number: string;
    totalCents: number;
  } | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    let live = true;
    let tries = 0;
    const ask = async () => {
      tries += 1;
      try {
        const res = await fetch(
          `/api/shop/order?session=${encodeURIComponent(session)}`,
        );
        if (res.ok) {
          const found = (await res.json()) as {
            number: string;
            totalCents: number;
          };
          if (!live) return;
          setOrder(found);
          onConfirmed();
          return;
        }
      } catch {}
      if (!live) return;
      if (tries >= CONFIRM_TRIES) setGaveUp(true);
      else setTimeout(ask, everyMs);
    };
    ask();
    return () => {
      live = false;
    };
    // Runs once per session; onConfirmed is read when the order is found.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, everyMs]);

  return (
    <section
      aria-label="Your order"
      aria-live="polite"
      className="bg-white/70 backdrop-blur-lg border border-white/80 rounded-[24px] shadow-[0_12px_32px_rgba(138,121,165,0.12)] p-5 sm:p-6 space-y-1.5"
    >
      {order ? (
        <>
          <h2 className="text-xl font-serif text-[#2D3436]">
            Thank you. Your order {order.number} is confirmed.
          </h2>
          <p className="text-[14px] font-sans text-stone-600">
            Total {formatPrice(order.totalCents)}. Keep the order number for any
            questions about it.
          </p>
        </>
      ) : gaveUp ? (
        <p className="text-[14px] font-sans text-stone-600">
          Your payment went through, and your order is still being recorded.
          Refresh this page in a minute to see its number.
        </p>
      ) : (
        <p className="text-[14px] font-sans text-stone-600">
          Confirming your payment…
        </p>
      )}
    </section>
  );
}

// The stopgap from KAN-37: skido2.com browsed in place. Its checkout refuses
// to load inside another site, so buying goes through the link. Sandboxed
// without top navigation, so the store can't take the person away.
function EmbeddedStore() {
  return (
    <div className="w-full space-y-3">
      <div className="flex justify-end w-full max-w-7xl mx-auto px-5 sm:px-6">
        <a
          href={SHOP_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-[12px] font-sans text-[#72618F] hover:text-[#8A79A5] underline decoration-[#8A79A5]/50 underline-offset-2 transition-colors"
        >
          Ready to buy? Order at skido2.com{" "}
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>
      <iframe
        src={SHOP_URL}
        title="SkiD O2 shop"
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
        className="block w-full h-[82vh] min-h-[480px] border-0 mix-blend-multiply [mask-image:linear-gradient(to_bottom,transparent,black_20px,black_calc(100%-20px),transparent)]"
      />
    </div>
  );
}

interface ShopViewProps {
  cart?: CartApi;
  onAddToCart?: (product: PublicProduct, variant: PublicVariant) => void;
  // Back from Stripe: the session to confirm (?shop_order=), or the cart to reopen (?shop=cart).
  orderSession?: string | null;
  startWithCartOpen?: boolean;
  navigate?: (url: string) => void; // tests replace leaving the page
  confirmEveryMs?: number;
}

const leavePage = (url: string) => window.location.assign(url);

export default function ShopView({
  cart,
  onAddToCart,
  orderSession,
  startWithCartOpen = false,
  navigate = leavePage,
  confirmEveryMs = 2000,
}: ShopViewProps = {}) {
  const [shop, setShop] = useState<WebShop | null>(null);
  const [cartOpen, setCartOpen] = useState(startWithCartOpen);
  const [checkingOut, setCheckingOut] = useState(false);
  const [checkoutProblem, setCheckoutProblem] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const [failed, setFailed] = useState(false);
  const [category, setCategory] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  // KAN-77: an open product has its own link, /shop?product=<id>, so a post
  // can point straight at one. Opening adds a history entry, so the back
  // button closes it; closing puts the focus back on its tile.
  const pushed = useRef(false);
  const openProduct = useCallback((id: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("product", id);
    window.history.pushState(
      { ...(window.history.state ?? {}), shopProduct: id },
      "",
      url,
    );
    pushed.current = true;
    setOpenId(id);
  }, []);
  const closeProduct = useCallback(() => {
    const id = openId;
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
    } else {
      const url = new URL(window.location.href);
      url.searchParams.delete("product");
      window.history.replaceState(window.history.state, "", url);
    }
    setOpenId(null);
    if (id)
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`[data-product="${id}"]`)?.focus(),
      );
  }, [openId]);
  useEffect(() => {
    const onPop = () => {
      pushed.current = false;
      setOpenId(new URL(window.location.href).searchParams.get("product"));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  // A link with ?product= opens that product once the list has loaded.
  const linked = useRef(
    typeof window !== "undefined"
      ? new URL(window.location.href).searchParams.get("product")
      : null,
  );

  // KAN-70: `fresh` re-reads the list past any cache after a reservation or a
  // sold-out refusal; if that fails, the list already shown stays.
  const mounted = useRef(true);
  const loadShop = useCallback((fresh = false) => {
    fetch("/api/shop?view=web", fresh ? { cache: "no-store" } : undefined)
      .then((res) => {
        if (!res.ok) throw new Error(`shop ${res.status}`);
        return res.json() as Promise<WebShop>;
      })
      .then((data) => mounted.current && setShop(data))
      .catch(() => mounted.current && !fresh && setFailed(true));
  }, []);

  useEffect(() => {
    mounted.current = true;
    loadShop();
    return () => {
      mounted.current = false;
    };
  }, [loadShop]);

  useEffect(() => {
    if (!shop || !linked.current) return;
    if (shop.products.some((p) => p.id === linked.current))
      setOpenId(linked.current);
    linked.current = null;
  }, [shop]);

  // KAN-84: a product opened counts as a page, only if it's one of ours (the
  // id can come from the address).
  const viewedId = shop?.products.find((p) => p.id === openId)?.id;
  useEffect(() => {
    if (viewedId) trackVisit(productPage(viewedId));
  }, [viewedId]);

  if (shop && shop.products.length === 0) return <EmbeddedStore />;

  // KAN-68: reserve mode has no cart, checkout or payment policies.
  const reserveMode = shop?.mode === "reserve";
  const reservationsOpen = shop?.reservationsOpen !== false;
  const lastDay = shop?.reserveUntil
    ? new Date(`${shop.reserveUntil}T12:00:00`).toLocaleDateString("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
      })
    : null;
  const reserve = reserveMode
    ? {
        open: reservationsOpen,
        onReserved: (r: Reserved) => {
          setAnnounce(
            `Reserved ${r.productName}. Your reservation number is ${r.number}.`,
          );
          loadShop(true);
        },
        onSoldOut: () => loadShop(true),
      }
    : undefined;
  const showCart = !!cart && !reserveMode;

  const add =
    onAddToCart ??
    (cart &&
      ((product: PublicProduct, variant: PublicVariant) => {
        cart.add({
          sku: variant.sku,
          productId: product.id,
          priceCents: variant.priceCents,
        });
        setAnnounce(
          `Added ${product.name}${variant.option ? `, ${variant.option}` : ""} to your cart.`,
        );
      }));
  const count = cart ? cartCount(cart.lines) : 0;

  // KAN-50: the server prices the cart and opens Stripe's page. Only SKUs and
  // quantities are sent.
  const checkout = async () => {
    if (!cart || checkingOut) return;
    setCheckingOut(true);
    setCheckoutProblem(null);
    const nameOf = (sku?: string) =>
      shop?.products.find((p) => p.variants.some((v) => v.sku === sku))?.name;
    try {
      const res = await fetch("/api/shop/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lines: cart.lines.map((l) => ({ sku: l.sku, quantity: l.quantity })),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        url?: string;
        error?: string;
        sku?: string;
      };
      if (res.ok && body.url) {
        navigate(body.url);
        return;
      }
      const name = nameOf(body.sku);
      setCheckoutProblem(
        body.error === "out_of_stock"
          ? `${name ?? "Something in your cart"} just sold out. Remove it or lower the quantity to check out.`
          : body.error === "unknown"
            ? `${name ?? "Something in your cart"} is no longer in the shop. Remove it to check out.`
            : "Checkout couldn't be opened just now. Please try again in a moment.",
      );
    } catch {
      setCheckoutProblem(
        "Checkout couldn't be opened just now. Please try again in a moment.",
      );
    }
    setCheckingOut(false);
  };

  const products =
    shop?.products.filter((p) => !category || p.category === category) ?? [];
  const openProductRow = shop?.products.find((p) => p.id === openId) ?? null;
  const chip = (active: boolean) =>
    `flex-shrink-0 py-1.5 px-4 rounded-full text-[13px] font-sans border transition-colors cursor-pointer ${
      active
        ? "bg-[#8A79A5] border-[#8A79A5] text-white"
        : "bg-white/60 border-white/80 text-stone-700 hover:border-[#8A79A5]"
    }`;

  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 pb-12 space-y-5">
      <div className="flex items-start justify-between gap-4 px-1">
        <div className="space-y-1.5">
          <h1 className="text-3xl sm:text-4xl font-serif text-[#2D3436]">
            Shop
          </h1>
          <p className="text-[14px] text-stone-600 font-sans">
            Yoga bags, accessories and clothes, chosen for your practice.
          </p>
          {reserveMode && (
            <p className="text-[14px] text-[#71608E] font-sans font-semibold max-w-2xl">
              {reservationsOpen
                ? `Reserve ${lastDay ? `until ${lastDay}` : "now"}. You won’t pay on the site: we’ll email you to arrange payment and delivery.`
                : "Reservations have closed. Thank you to everyone who reserved."}
            </p>
          )}
        </div>
        {showCart && (
          <button
            onClick={() => setCartOpen(!cartOpen)}
            aria-expanded={cartOpen}
            aria-label={`Cart, ${count} ${count === 1 ? "item" : "items"}`}
            className={`flex-shrink-0 inline-flex items-center gap-2 py-2 px-4 rounded-full border text-[14px] font-sans transition-colors cursor-pointer ${
              cartOpen
                ? "bg-[#8A79A5] border-[#8A79A5] text-white"
                : "bg-white/70 border-white/80 text-stone-700 hover:border-[#8A79A5]"
            }`}
          >
            <ShoppingBag className="w-4 h-4" aria-hidden="true" />
            Cart
            <span
              className={`min-w-5 h-5 px-1.5 rounded-full text-[11.5px] font-semibold flex items-center justify-center ${cartOpen ? "bg-white/25" : "bg-[#E8E1F2] text-[#71608E]"}`}
            >
              {count}
            </span>
          </button>
        )}
      </div>
      <p role="status" className="sr-only">
        {announce}
      </p>

      {orderSession && (
        <OrderConfirmation
          session={orderSession}
          everyMs={confirmEveryMs}
          onConfirmed={() => cart?.clear()}
        />
      )}

      {showCart && cart && cartOpen && shop && (
        <CartPanel
          cart={cart}
          shop={shop}
          onCheckout={checkout}
          busy={checkingOut}
          problem={checkoutProblem}
          onQuantity={(sku, name, quantity) => {
            cart.setQuantity(sku, quantity);
            setAnnounce(
              `${name}: ${Math.max(1, Math.min(MAX_QUANTITY, quantity))} in your cart.`,
            );
          }}
          onRemove={(sku, name) => {
            cart.remove(sku);
            setAnnounce(`Removed ${name} from your cart.`);
          }}
        />
      )}

      {failed && (
        <p className="text-center text-[14px] text-stone-500 font-sans py-10">
          The shop couldn't be loaded just now. Please try again later.
        </p>
      )}

      {!failed && shop && shop.categories.length > 1 && (
        <div
          className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0"
          role="group"
          aria-label="Categories"
        >
          <button
            onClick={() => setCategory(null)}
            aria-pressed={category === null}
            className={chip(category === null)}
          >
            All
          </button>
          {shop.categories.map((c) => (
            <button
              key={c.id}
              onClick={() => setCategory(c.id)}
              aria-pressed={category === c.id}
              className={chip(category === c.id)}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}

      {!failed && (
        <div
          className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4"
          aria-busy={!shop}
        >
          {!shop &&
            Array.from({ length: 8 }, (_, i) => (
              <div
                key={i}
                data-testid="shop-placeholder"
                className="rounded-[24px] bg-white/40 border border-white/60 overflow-hidden animate-pulse"
              >
                <div className="aspect-square bg-stone-100/70" />
                <div className="p-4 space-y-2">
                  <div className="h-4 rounded bg-stone-100/80 w-4/5" />
                  <div className="h-4 rounded bg-stone-100/80 w-1/3" />
                </div>
              </div>
            ))}
          {products.map((p) => (
            <ProductTile
              key={p.id}
              product={p}
              onOpen={() => openProduct(p.id)}
            />
          ))}
        </div>
      )}

      {openProductRow && (
        <ProductDialog
          key={openProductRow.id}
          product={openProductRow}
          onClose={closeProduct}
          onAddToCart={add}
          reserve={reserve}
        />
      )}

      {!failed && shop && !reserveMode && (
        <div className="flex justify-center pt-2">
          <PolicyLinks />
        </div>
      )}
    </div>
  );
}
