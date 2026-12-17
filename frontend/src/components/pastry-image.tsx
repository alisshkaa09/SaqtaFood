import Image from "next/image";
import { pastryKindFor } from "@/lib/pastry-kind";
import styles from "./pastry-image.module.css";

/** A 3D stand-in chosen by the product's name; products we do not recognise get their first letter. */
export function PastryImage({ name, size = 64 }: { name: string; size?: number }) {
  const kind = pastryKindFor(name);
  return kind
    ? <Image src={`/images/pastry/${kind}.webp`} alt="" width={size} height={size} className={styles.image} />
    : <span className={styles.letter} style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</span>;
}
