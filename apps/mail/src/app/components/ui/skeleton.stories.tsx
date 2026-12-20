import type { Meta, StoryObj } from "@storybook/react-vite"
import { PeopleSkeleton, Skeleton } from "./skeleton"

const meta = { title: "UI/Skeleton", component: Skeleton, args: { className: "h-3 w-40" } } satisfies Meta<typeof Skeleton>
export default meta

export const Line: StoryObj<typeof meta> = {}
export const People: StoryObj<typeof meta> = { render: () => <div className="w-80"><PeopleSkeleton rows={3} /></div> }
