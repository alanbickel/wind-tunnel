import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import type {
  ComponentDetails,
  GroupName,
} from "../../application/details/details";
import { Button } from "../shared/Button";
import { closeOnLeave, focusChecked, moveOrClose } from "../shared/menu-keys";
import styles from "./AccountMenu.module.css";
import type { AccountGroupEdits } from "./useAccountGroupEdits";

export interface AccountMenuProps {
  readonly details: ComponentDetails;
  readonly accountEdits: AccountGroupEdits;
  /** Says what an edit did, without moving the focus. */
  readonly announce: (message: string) => void;
}

/** What the menu button says of a box in no account. */
const DEFAULT_ACCOUNT = "The default account";

/**
 * A box's account, as a menu button (UX design §4, "Moving a box"): it
 * reads the account's name, and opens a menu of every account, then the
 * default account, the box's own checked, then New account, if it's
 * offered. Enter, Space, or Down opens it on the checked item; the arrow
 * keys, Home, and End move; Enter or Space picks; Escape closes it. Each
 * pick puts the focus back on the button, and a move says what moved.
 */
export function AccountMenu(props: AccountMenuProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const name = props.details.account?.name ?? DEFAULT_ACCOUNT;
  const close = () => {
    buttonRef.current?.focus();
    setOpen(false);
  };
  return (
    <div
      className={styles.account}
      onBlur={(event) => {
        closeOnLeave(event, () => {
          setOpen(false);
        });
      }}
      onKeyDown={(event) => {
        openOnDown(event, () => {
          setOpen(true);
        });
      }}
    >
      <AccountButton {...{ buttonRef, menuId, open, setOpen, name }} />
      {open && <AccountItems {...props} menuId={menuId} close={close} />}
    </div>
  );
}

interface AccountButtonProps {
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly menuId: string;
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  /** The box's account's name, or "The default account". */
  readonly name: string;
}

/** The menu button: the account's name and a chevron, named "Account: prod". */
function AccountButton(props: AccountButtonProps) {
  const { buttonRef, menuId, open, setOpen, name } = props;
  return (
    <Button
      ref={buttonRef}
      popup="menu"
      label={`Account: ${name}`}
      expanded={open}
      controls={open ? menuId : undefined}
      onClick={() => {
        setOpen(!open);
      }}
    >
      {name} <ChevronIcon />
    </Button>
  );
}

/** Down on the menu button opens the menu, as Enter and Space do. */
function openOnDown(event: KeyboardEvent<HTMLElement>, open: () => void) {
  if (event.key !== "ArrowDown") return;
  if (!(event.target instanceof HTMLButtonElement)) return;
  if (event.target.getAttribute("aria-haspopup") !== "menu") return;
  event.preventDefault();
  open();
}

/** A chevron: the menu button's mark, decorative beside its name. */
function ChevronIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
      focusable="false"
      className={styles.chevron}
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

interface AccountItemsProps extends AccountMenuProps {
  readonly menuId: string;
  /** Closes the menu, with the focus back on its button. */
  readonly close: () => void;
}

/** One radio item of the menu: an account, or the default account. */
interface AccountChoice {
  readonly key: string;
  readonly text: string;
  readonly checked: boolean;
  /** Makes the move, and returns what to announce; undefined if nothing moved. */
  readonly pick: () => string | undefined;
}

/** The open menu: the accounts, the default account, then New account. */
function AccountItems(props: AccountItemsProps) {
  const { details, accountEdits, menuId, close } = props;
  const choices = choicesOf(details, accountEdits);
  return (
    <ul
      ref={focusChecked}
      id={menuId}
      role="menu"
      aria-label="Account"
      className={styles.menu}
      onKeyDown={(event) => {
        moveOrClose(event, close);
      }}
    >
      {choices.map((choice) => (
        <li key={choice.key} role="none">
          <ChoiceItem {...props} choice={choice} />
        </li>
      ))}
      {details.offersNewAccount && <NewAccountItem {...props} />}
    </ul>
  );
}

/**
 * A separator, then New account, which makes an account of the box and
 * selects it.
 */
function NewAccountItem({ details, accountEdits, close }: AccountItemsProps) {
  return (
    <>
      <li role="separator" className={styles.separator} />
      <li role="none">
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          className={styles.item}
          onClick={() => {
            close();
            accountEdits.make(details.componentId);
          }}
        >
          <span aria-hidden="true" className={styles.check} />
          New account
        </button>
      </li>
    </>
  );
}

/** Each account, in the architecture's order, then the default account. */
function choicesOf(
  details: ComponentDetails,
  edits: AccountGroupEdits,
): AccountChoice[] {
  const { componentId, account } = details;
  const accounts = details.accounts.map((g: GroupName): AccountChoice => ({
    key: g.groupId,
    text: g.name,
    checked: g.groupId === account?.groupId,
    pick: () => edits.add({ groupId: g.groupId, componentId }),
  }));
  const defaultAccount = {
    key: "",
    text: DEFAULT_ACCOUNT,
    checked: account === undefined,
    pick: () => edits.removeFrom(componentId),
  };
  return [...accounts, defaultAccount];
}

interface ChoiceItemProps extends AccountItemsProps {
  readonly choice: AccountChoice;
}

/**
 * One radio item; its check mark is a character, not just a color.
 * Picking the checked one only closes the menu.
 */
function ChoiceItem({ choice, close, announce }: ChoiceItemProps) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={choice.checked}
      tabIndex={-1}
      className={styles.item}
      onClick={() => {
        close();
        if (choice.checked) return;
        const said = choice.pick();
        if (said !== undefined) announce(said);
      }}
    >
      <span aria-hidden="true" className={styles.check}>
        {choice.checked ? "✓" : ""}
      </span>
      {choice.text}
    </button>
  );
}
