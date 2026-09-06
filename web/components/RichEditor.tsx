import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import TextAlign from "@tiptap/extension-text-align";
import {
  Undo2,
  Redo2,
  Heading2,
  Bold,
  Italic,
  Underline as UnderlineIcon,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  ListOrdered,
  List,
  Indent,
  Outdent,
  Quote,
  Strikethrough,
} from "lucide-react";

type Tool = {
  name: string;
  icon: React.ElementType;
  run: () => void;
  active?: boolean;
  disabled?: boolean;
};

type Separator = { separator: true };

export function RichEditor({
  onChange,
}: {
  onChange: (text: string, html: string) => void;
}) {
  const editor = useEditor({
    shouldRerenderOnTransaction: true,
    extensions: [
      StarterKit.configure({ underline: false, link: false }),
      Underline,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
    ],
    content: "",
    editorProps: {
      attributes: {
        "aria-label": "Email message",
        role: "textbox",
        "aria-multiline": "true",
        "data-placeholder": "Type Your Reply...",
      },
    },
    onUpdate: ({ editor }) => onChange(editor.getText(), editor.getHTML()),
  });

  if (!editor) return null;

  const tools: (Tool | Separator)[] = [
    // ── History ──────────────────────────────────────────────
    {
      name: "Undo",
      icon: Undo2,
      run: () => editor.chain().focus().undo().run(),
      disabled: !editor.can().undo(),
    },
    {
      name: "Redo",
      icon: Redo2,
      run: () => editor.chain().focus().redo().run(),
      disabled: !editor.can().redo(),
    },
    { separator: true },
    // ── Heading ──────────────────────────────────────────────
    {
      name: "Heading",
      icon: Heading2,
      run: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
      active: editor.isActive("heading", { level: 2 }),
    },
    { separator: true },
    // ── Inline formatting ────────────────────────────────────
    {
      name: "Bold",
      icon: Bold,
      run: () => editor.chain().focus().toggleBold().run(),
      active: editor.isActive("bold"),
    },
    {
      name: "Italic",
      icon: Italic,
      run: () => editor.chain().focus().toggleItalic().run(),
      active: editor.isActive("italic"),
    },
    {
      name: "Underline",
      icon: UnderlineIcon,
      run: () => editor.chain().focus().toggleUnderline().run(),
      active: editor.isActive("underline"),
    },
    { separator: true },
    // ── Alignment ────────────────────────────────────────────
    {
      name: "Align left",
      icon: AlignLeft,
      run: () => editor.chain().focus().setTextAlign("left").run(),
      active: editor.isActive({ textAlign: "left" }),
    },
    {
      name: "Align center",
      icon: AlignCenter,
      run: () => editor.chain().focus().setTextAlign("center").run(),
      active: editor.isActive({ textAlign: "center" }),
    },
    {
      name: "Align right",
      icon: AlignRight,
      run: () => editor.chain().focus().setTextAlign("right").run(),
      active: editor.isActive({ textAlign: "right" }),
    },
    {
      name: "Justify",
      icon: AlignJustify,
      run: () => editor.chain().focus().setTextAlign("justify").run(),
      active: editor.isActive({ textAlign: "justify" }),
    },
    { separator: true },
    // ── Lists & indentation ──────────────────────────────────
    {
      name: "Numbered list",
      icon: ListOrdered,
      run: () => editor.chain().focus().toggleOrderedList().run(),
      active: editor.isActive("orderedList"),
    },
    {
      name: "Bulleted list",
      icon: List,
      run: () => editor.chain().focus().toggleBulletList().run(),
      active: editor.isActive("bulletList"),
    },
    {
      name: "Indent",
      icon: Indent,
      run: () => editor.chain().focus().sinkListItem("listItem").run(),
      disabled: !editor.can().sinkListItem("listItem"),
    },
    {
      name: "Outdent",
      icon: Outdent,
      run: () => editor.chain().focus().liftListItem("listItem").run(),
      disabled: !editor.can().liftListItem("listItem"),
    },
    // ── Blockquote ───────────────────────────────────────────
    {
      name: "Quote",
      icon: Quote,
      run: () => editor.chain().focus().toggleBlockquote().run(),
      active: editor.isActive("blockquote"),
    },
    { separator: true },
    // ── Strikethrough ────────────────────────────────────────
    {
      name: "Strikethrough",
      icon: Strikethrough,
      run: () => editor.chain().focus().toggleStrike().run(),
      active: editor.isActive("strike"),
    },
  ];

  return (
    <div className="rich-editor">
      <div
        className="editor-toolbar"
        role="toolbar"
        aria-label="Message formatting"
      >
        {tools.map((t, i) =>
          "separator" in t ? (
            <span key={`sep-${i}`} className="toolbar-sep" aria-hidden="true" />
          ) : (
            <button
              type="button"
              key={t.name}
              title={t.name}
              aria-label={t.name}
              aria-pressed={t.active}
              disabled={t.disabled}
              className={t.active ? "active" : ""}
              onClick={t.run}
            >
              <t.icon size={19} />
            </button>
          ),
        )}
      </div>
      <EditorContent editor={editor} />
    </div>
  );
}
