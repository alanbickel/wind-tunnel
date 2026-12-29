import { useContext } from "react";
import type {
  AccountPart,
  ComponentPart,
  Message,
  MessagePart,
} from "../../application/run-analysis/findings/message";
import { partText } from "../../application/run-analysis/findings/message-format";
import type { ComponentNames } from "../../application/run-analysis/component-names";
import { Button } from "../shared/Button";
import { AccountLinksContext } from "./account-links";
import { ComponentLinksContext, type ComponentLinks } from "./component-links";
import styles from "./MessageText.module.css";

/**
 * The parts set apart from the words around them, by kind. Item 11 of the
 * roadmap turns them into links to the diagram and charts.
 */
const SET_APART: Readonly<Record<MessagePart["kind"], string | undefined>> = {
  text: undefined,
  number: undefined,
  component: styles.component,
  account: styles.account,
  time: styles.time,
};

export interface MessageTextProps {
  readonly message: Message;
  /** Names the components in it. */
  readonly nameOf: ComponentNames;
}

/**
 * A finding's or the verdict's sentence, worded as the CLI words it
 * (`partText`), with components, by name, and times set apart. An account's
 * name selects the account, where `AccountLinksContext` says it can and the
 * project still has the account.
 */
export function MessageText({ message, nameOf }: MessageTextProps) {
  // A message never reorders, so a part's index is its identity.
  return message.map((part, i) => <Part key={i} part={part} nameOf={nameOf} />);
}

interface PartProps {
  readonly part: MessagePart;
  readonly nameOf: ComponentNames;
}

function Part({ part, nameOf }: PartProps) {
  const links = useContext(AccountLinksContext);
  const componentLinks = useContext(ComponentLinksContext);
  const className = SET_APART[part.kind];
  const text = partText(part, nameOf);
  if (part.kind === "account" && links?.has(part.accountId)) {
    return <AccountButton part={part} select={links.select} />;
  }
  if (part.kind === "component" && isLinkable(part, componentLinks)) {
    return (
      <ComponentButton
        componentId={part.componentId}
        name={text}
        select={componentLinks.select}
      />
    );
  }
  if (className === undefined) return text;
  return <span className={className}>{text}</span>;
}

/** Whether the component part is one the sentence links, and the project still has it. */
function isLinkable(
  part: ComponentPart,
  links: ComponentLinks | undefined,
): links is ComponentLinks {
  return part.linked === true && links?.has(part.componentId) === true;
}

interface ComponentButtonProps {
  readonly componentId: string;
  readonly name: string;
  readonly select: (componentId: string) => void;
}

/** The component's name, as a button that selects its box. */
function ComponentButton({ componentId, name, select }: ComponentButtonProps) {
  return (
    <Button
      variant="link"
      onClick={() => {
        select(componentId);
      }}
    >
      {name}
    </Button>
  );
}

interface AccountButtonProps {
  readonly part: AccountPart;
  readonly select: (accountId: string) => void;
}

/** The account's name, as a button that selects it. */
function AccountButton({ part, select }: AccountButtonProps) {
  return (
    <Button
      variant="link"
      onClick={() => {
        select(part.accountId);
      }}
    >
      {part.name}
    </Button>
  );
}
